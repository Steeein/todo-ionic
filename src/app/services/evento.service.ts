import { Injectable, OnDestroy, inject } from '@angular/core';
import { BehaviorSubject, Observable, Subscription } from 'rxjs';

import { AuthService } from '../core/auth.service';
import { RegistroService } from '../core/registro.service';
import { RendimientoService } from '../core/rendimiento.service';
import {
  ProveedorCalendario,
  ResultadoExportacionCalendario,
  ResultadoImportacionCalendario,
} from '../models/calendario.model';
import {
  DatosEvento,
  Evento,
  EstadoEvento,
  FiltroEventos,
  OrigenEvento,
  ResumenEventos,
} from '../models/evento.model';
import { EventoExterno } from '../models/calendario.model';
import { AlmacenamientoEventosService } from './almacenamiento-eventos.service';
import { CalendarioService, NOMBRES_PROVEEDOR } from './calendario.service';
import { NotificacionesService } from './notificaciones.service';
import { PerfilService } from './perfil.service';
import { SincronizacionService } from './sincronizacion.service';
import { TiempoRealService } from './tiempo-real.service';

/**
 * Estado y operaciones de la agenda de eventos.
 *
 * Es el servicio que coordina a todos los demás, y por eso conviene decir qué
 * decide él y qué delega:
 *
 *  - **Decide**: cuándo un evento pasa a `pendiente`, cómo sube la versión,
 *    qué es un duplicado al importar y qué se publica al canal en vivo.
 *  - **Delega**: cifrar y guardar (`AlmacenamientoEventosService`), programar
 *    avisos (`NotificacionesService`), hablar con Google y Outlook
 *    (`CalendarioService`), propagar (`TiempoRealService`) y saber si hay red
 *    (`SincronizacionService`).
 *
 * ## Primero el dispositivo, después la red
 *
 * El criterio que la Unidad 3 fijó para las tareas se mantiene aquí y es lo
 * que permite cumplir el requisito de "almacenamiento local y sincronización":
 * **ninguna escritura depende de la red**. Guardar un evento lo guarda en el
 * teléfono y lo marca `pendiente`; enviarlo al calendario externo es una
 * operación distinta, que se puede reintentar. Un usuario sin señal usa la
 * aplicación igual, y lo que escribió se sube solo cuando vuelve la conexión.
 *
 * ## Versiones
 *
 * Cada escritura incrementa `version`. Es lo que permite que dos sesiones del
 * mismo usuario se pisen sin perder datos: quien recibe un cambio compara
 * versiones antes de aplicarlo. Es más robusto que comparar relojes, porque
 * los relojes de dos dispositivos no coinciden y el de un emulador puede estar
 * desfasado horas.
 */
@Injectable({ providedIn: 'root' })
export class EventoService implements OnDestroy {
  private readonly _eventos = new BehaviorSubject<Evento[]>([]);
  readonly eventos$: Observable<Evento[]> = this._eventos.asObservable();

  private readonly almacenamiento = inject(AlmacenamientoEventosService);
  private readonly notificaciones = inject(NotificacionesService);
  private readonly calendario = inject(CalendarioService);
  private readonly perfil = inject(PerfilService);
  private readonly tiempoReal = inject(TiempoRealService);
  private readonly sincronizacion = inject(SincronizacionService);
  private readonly auth = inject(AuthService);
  private readonly registro = inject(RegistroService);
  private readonly rendimiento = inject(RendimientoService);

  private usuarioCargado: string | null = null;
  private suscripcionEnVivo?: Subscription;

  constructor() {
    this.rendimiento.definirUmbral('eventos:inicializar', 800);
    this.rendimiento.definirUmbral('eventos:importar', 15_000);
    this.rendimiento.definirUmbral('eventos:exportar', 15_000);
  }

  ngOnDestroy(): void {
    this.suscripcionEnVivo?.unsubscribe();
    this.tiempoReal.desconectar();
  }

  // --- Ciclo de vida ------------------------------------------------------

  /**
   * Carga la agenda del usuario con la sesión abierta, abre el canal en vivo y
   * reprograma los recordatorios.
   *
   * Lo de reprogramar no es un adorno: Android borra las alarmas pendientes al
   * reiniciar el teléfono y al actualizar la aplicación. Sin este paso, un
   * usuario que reinicia su equipo deja de recibir los recordatorios de todos
   * los eventos que ya tenía, y no hay forma de que lo note hasta que llega
   * tarde a uno.
   */
  async inicializar(): Promise<void> {
    const sesion = this.auth.sesionActual();

    if (!sesion) {
      this.olvidar();
      return;
    }
    if (this.usuarioCargado === sesion.id) {
      return;
    }

    await this.rendimiento.medir('eventos:inicializar', async () => {
      this.usuarioCargado = sesion.id;

      await this.perfil.inicializar();
      await this.calendario.cargarCredenciales();

      const guardados = await this.almacenamiento.cargar();
      const alDia = guardados.map((evento) => this.conEstadoRecalculado(evento));
      this._eventos.next(alDia);

      this.abrirCanalEnVivo(sesion.id);
      await this.reprogramarTodos();

      this.registro.info('Eventos', 'Agenda cargada', { eventos: alDia.length });
    });
  }

  /** Vacía el estado en memoria y cierra el canal. Se llama al cerrar sesión. */
  olvidar(): void {
    this.usuarioCargado = null;
    this._eventos.next([]);
    this.suscripcionEnVivo?.unsubscribe();
    this.suscripcionEnVivo = undefined;
    this.tiempoReal.desconectar();
  }

  // --- Consultas ----------------------------------------------------------

  listar(): Evento[] {
    return this._eventos.value;
  }

  buscar(id: string): Evento | undefined {
    return this._eventos.value.find((evento) => evento.id === id);
  }

  /**
   * Lista filtrada y ordenada, tal como la pinta la pantalla.
   *
   * El orden no es el mismo para todos los filtros, y eso es deliberado: los
   * próximos se ordenan de más cercano a más lejano, porque lo urgente va
   * arriba; los pasados, al revés, porque lo que interesa de un historial es
   * lo último que ocurrió.
   */
  filtrar(filtro: FiltroEventos, texto = ''): Evento[] {
    const ahora = Date.now();
    const consulta = texto.trim().toLowerCase();

    const coincide = (evento: Evento): boolean => {
      if (!consulta) {
        return true;
      }
      return (
        evento.titulo.toLowerCase().includes(consulta) ||
        evento.descripcion.toLowerCase().includes(consulta) ||
        evento.etiquetas.some((etiqueta) => etiqueta.toLowerCase().includes(consulta)) ||
        (evento.lugar?.nombre ?? '').toLowerCase().includes(consulta)
      );
    };

    const enElFiltro = (evento: Evento): boolean => {
      const inicio = Date.parse(evento.inicio);
      const fin = Date.parse(evento.fin);
      switch (filtro) {
        case 'proximos':
          return fin >= ahora;
        case 'pasados':
          return fin < ahora;
        case 'hoy':
          return this.esHoy(evento);
        default:
          return true;
      }
    };

    const filtrados = this._eventos.value.filter(
      (evento) => enElFiltro(evento) && coincide(evento),
    );

    return filtrados.sort((a, b) =>
      filtro === 'pasados'
        ? Date.parse(b.inicio) - Date.parse(a.inicio)
        : Date.parse(a.inicio) - Date.parse(b.inicio),
    );
  }

  /** Cifras para los distintivos de la cabecera. */
  resumen(): ResumenEventos {
    const ahora = Date.now();
    const eventos = this._eventos.value;
    return {
      total: eventos.length,
      proximos: eventos.filter(
        (evento) => Date.parse(evento.inicio) >= ahora && evento.estado !== 'cancelado',
      ).length,
      hoy: eventos.filter((evento) => this.esHoy(evento)).length,
      pendientesDeSincronizar: eventos.filter(
        (evento) => evento.estadoSync === 'pendiente' || evento.estadoSync === 'local',
      ).length,
      conRecordatorio: eventos.filter((evento) => evento.recordatorios.length > 0).length,
    };
  }

  /** Eventos que todavía no se enviaron a ningún calendario externo. */
  pendientes(): Evento[] {
    return this._eventos.value.filter(
      (evento) => evento.estadoSync === 'pendiente' || evento.estadoSync === 'local',
    );
  }

  // --- Altas, bajas y modificaciones --------------------------------------

  /** Crea un evento, lo guarda cifrado y programa sus recordatorios. */
  async agregar(datos: DatosEvento): Promise<Evento> {
    const ahora = new Date().toISOString();
    const { inicio, fin } = this.rangoValido(datos.inicio, datos.fin);

    const evento: Evento = {
      id: this.nuevoId(),
      titulo: datos.titulo.trim(),
      descripcion: datos.descripcion.trim(),
      inicio,
      fin,
      todoElDia: datos.todoElDia,
      lugar: datos.lugar,
      foto: datos.foto,
      estado: this.estadoSegunFecha(inicio, fin, 'programado'),
      asistire: true,
      asistentes: this.correosValidos(datos.asistentes),
      etiquetas: this.etiquetasValidas(datos.etiquetas),
      recordatorios: [],
      origen: 'local',
      idExterno: null,
      calendarioExterno: null,
      idRemoto: null,
      estadoSync: 'pendiente',
      creadoEn: ahora,
      actualizadoEn: ahora,
      sincronizadoEn: null,
      version: 1,
    };

    const conAvisos = await this.conRecordatorios(evento, datos.minutosRecordatorio);
    await this.publicar([...this._eventos.value, conAvisos]);
    this.tiempoReal.publicar('alta', conAvisos);

    this.registro.info('Eventos', 'Evento creado', {
      eventoId: conAvisos.id,
      recordatorios: conAvisos.recordatorios.length,
      conLugar: !!conAvisos.lugar,
    });
    return conAvisos;
  }

  /** Actualiza un evento y vuelve a programar sus recordatorios. */
  async actualizar(id: string, datos: DatosEvento): Promise<Evento | null> {
    const anterior = this.buscar(id);
    if (!anterior) {
      return null;
    }

    const { inicio, fin } = this.rangoValido(datos.inicio, datos.fin);
    const cambioLaHora = anterior.inicio !== inicio;

    const actualizado: Evento = {
      ...anterior,
      titulo: datos.titulo.trim(),
      descripcion: datos.descripcion.trim(),
      inicio,
      fin,
      todoElDia: datos.todoElDia,
      lugar: datos.lugar,
      foto: datos.foto,
      asistentes: this.correosValidos(datos.asistentes),
      etiquetas: this.etiquetasValidas(datos.etiquetas),
      estado: this.estadoSegunFecha(inicio, fin, anterior.estado),
      estadoSync: 'pendiente',
      actualizadoEn: new Date().toISOString(),
      version: anterior.version + 1,
    };

    const conAvisos = await this.conRecordatorios(actualizado, datos.minutosRecordatorio);
    await this.publicar(
      this._eventos.value.map((evento) => (evento.id === id ? conAvisos : evento)),
    );
    this.tiempoReal.publicar('edicion', conAvisos);

    // Cambiar la hora de un evento es justo el caso que el enunciado pide
    // avisar: quien lo tenía anotado necesita enterarse.
    if (cambioLaHora && this.perfil.preferencias().cambiosDeEvento) {
      await this.notificaciones.avisarAhora(
        'Cambió la hora de un evento',
        `${conAvisos.titulo} ahora comienza el ${this.fechaLegible(conAvisos.inicio)}.`,
        { eventoId: conAvisos.id, motivo: 'cambio-de-hora' },
      );
    }

    return conAvisos;
  }

  /** Marca o desmarca la asistencia del usuario. */
  async alternarAsistencia(id: string): Promise<void> {
    const evento = this.buscar(id);
    if (!evento) {
      return;
    }

    const actualizado: Evento = {
      ...evento,
      asistire: !evento.asistire,
      estadoSync: 'pendiente',
      actualizadoEn: new Date().toISOString(),
      version: evento.version + 1,
    };

    // Quien deja de asistir no quiere seguir recibiendo recordatorios.
    if (!actualizado.asistire) {
      await this.notificaciones.cancelarRecordatorios(actualizado.recordatorios);
      actualizado.recordatorios = [];
    } else {
      const programado = await this.conRecordatorios(
        actualizado,
        this.perfil.preferencias().minutosPorOmision,
      );
      actualizado.recordatorios = programado.recordatorios;
    }

    await this.publicar(
      this._eventos.value.map((item) => (item.id === id ? actualizado : item)),
    );
    this.tiempoReal.publicar('edicion', actualizado);
  }

  /**
   * Cancela un evento sin borrarlo.
   *
   * Cancelar y eliminar son cosas distintas y la aplicación las trata
   * distinto: un evento cancelado sigue en la lista, con su distintivo, porque
   * al usuario le sirve saber que *existía* y se cayó. Lo que sí desaparecen
   * son sus recordatorios, y se emite el aviso de cambio de estado que pide el
   * enunciado.
   */
  async cancelar(id: string, motivo = ''): Promise<void> {
    const evento = this.buscar(id);
    if (!evento || evento.estado === 'cancelado') {
      return;
    }

    await this.notificaciones.cancelarRecordatorios(evento.recordatorios);

    const cancelado: Evento = {
      ...evento,
      estado: 'cancelado',
      recordatorios: [],
      estadoSync: 'pendiente',
      actualizadoEn: new Date().toISOString(),
      version: evento.version + 1,
    };

    await this.publicar(
      this._eventos.value.map((item) => (item.id === id ? cancelado : item)),
    );
    this.tiempoReal.publicar('edicion', cancelado);

    if (this.perfil.preferencias().cambiosDeEvento) {
      await this.notificaciones.avisarAhora(
        'Evento cancelado',
        motivo ? `${evento.titulo}: ${motivo}` : `${evento.titulo} fue cancelado.`,
        { eventoId: evento.id, motivo: 'cancelacion' },
      );
    }

    this.registro.info('Eventos', 'Evento cancelado', { eventoId: id });
  }

  /** Elimina un evento del dispositivo y cancela sus avisos. */
  async eliminar(id: string): Promise<void> {
    const evento = this.buscar(id);
    if (!evento) {
      return;
    }

    await this.notificaciones.cancelarRecordatorios(evento.recordatorios);
    await this.publicar(this._eventos.value.filter((item) => item.id !== id));
    this.tiempoReal.publicarBaja(id, evento.version + 1);

    this.registro.info('Eventos', 'Evento eliminado', { eventoId: id });
  }

  /** Vuelve a programar los recordatorios de un evento con otras anticipaciones. */
  async cambiarRecordatorios(id: string, minutos: number[]): Promise<Evento | null> {
    const evento = this.buscar(id);
    if (!evento) {
      return null;
    }

    const conAvisos = await this.conRecordatorios(
      { ...evento, actualizadoEn: new Date().toISOString(), version: evento.version + 1 },
      minutos,
    );
    await this.publicar(
      this._eventos.value.map((item) => (item.id === id ? conAvisos : item)),
    );
    return conAvisos;
  }

  /** Completa el detalle del lugar de un evento con lo que devolvió la API externa. */
  async anotarDetalleDeLugar(id: string, detalle: string): Promise<void> {
    const evento = this.buscar(id);
    if (!evento?.lugar) {
      return;
    }
    const actualizado: Evento = {
      ...evento,
      lugar: { ...evento.lugar, detalle },
      actualizadoEn: new Date().toISOString(),
    };
    await this.publicar(
      this._eventos.value.map((item) => (item.id === id ? actualizado : item)),
    );
  }

  // --- Calendarios externos -----------------------------------------------

  /**
   * Importa eventos desde un calendario externo y los añade a la agenda.
   *
   * La regla contra duplicados es la misma que en la Unidad 3, adaptada: se
   * compara el par **proveedor + identificador externo**. Comparar sólo el
   * identificador sería un error, porque Google y Outlook pueden emitir
   * cadenas iguales para eventos distintos; y comparar por título y hora daría
   * falsos positivos con las clases que se repiten todas las semanas.
   */
  async importarDeCalendario(
    proveedor: ProveedorCalendario,
    contenidoIcs?: string,
  ): Promise<ResultadoImportacionCalendario> {
    return this.rendimiento.medir('eventos:importar', async () => {
      if (proveedor !== 'ics') {
        const conexion = await this.sincronizacion.estadoConexion();
        if (!conexion.enLinea) {
          return this.calendario.resultadoImportacion(
            proveedor,
            {
              ok: false,
              codigo: 'sin-conexion',
              mensaje: 'Sin conexión: no se puede sincronizar ahora.',
              eventos: [],
              descartados: 0,
            },
            0,
            0,
          );
        }
      }

      const lectura =
        proveedor === 'ics'
          ? this.calendario.importarIcs(contenidoIcs ?? '')
          : await this.calendario.listarExternos(proveedor);

      if (!lectura.ok) {
        return this.calendario.resultadoImportacion(proveedor, lectura, 0, 0);
      }

      const conocidos = new Set(
        this._eventos.value
          .filter((evento) => evento.idExterno)
          .map((evento) => `${evento.origen}:${evento.idExterno}`),
      );

      const nuevos: Evento[] = [];
      let omitidos = 0;

      for (const externo of lectura.eventos) {
        const llave = externo.id ? `${proveedor}:${externo.id}` : null;
        if (llave && conocidos.has(llave)) {
          omitidos++;
          continue;
        }
        nuevos.push(this.desdeExterno(externo, proveedor));
        if (llave) {
          conocidos.add(llave);
        }
      }

      if (nuevos.length) {
        await this.publicar([...this._eventos.value, ...nuevos]);
        // Los importados también merecen recordatorios: si no, un evento que
        // el usuario trajo de su calendario quedaría sin aviso y parecería que
        // la importación "no hizo nada".
        await this.programarLista(nuevos);
      }

      this.registro.info('Eventos', 'Importación de calendario terminada', {
        proveedor,
        importados: nuevos.length,
        omitidos,
      });

      return this.calendario.resultadoImportacion(proveedor, lectura, nuevos.length, omitidos);
    });
  }

  /**
   * Envía al calendario externo los eventos que todavía no llegaron.
   *
   * Un evento que vino de ese mismo proveedor no se reenvía: ya está allí, y
   * mandarlo otra vez crearía un gemelo en el calendario del usuario. Los que
   * fallan conservan su estado `pendiente` y se reintentan después; nunca se
   * marcan como enviados "por si acaso".
   */
  async exportarACalendario(
    proveedor: ProveedorCalendario,
  ): Promise<ResultadoExportacionCalendario> {
    return this.rendimiento.medir('eventos:exportar', async () => {
      if (proveedor === 'ics') {
        return this.calendario.resultadoExportacion(
          proveedor,
          0,
          0,
          'formato-invalido',
          'Un archivo .ics se descarga desde el botón de exportar.',
        );
      }

      const conexion = await this.sincronizacion.estadoConexion();
      if (!conexion.enLinea) {
        return this.calendario.resultadoExportacion(
          proveedor,
          0,
          0,
          'sin-conexion',
          'Sin conexión. Los eventos quedan guardados y se enviarán más tarde.',
        );
      }

      const porEnviar = this.pendientes().filter(
        (evento) => evento.estado !== 'cancelado' && evento.origen !== proveedor,
      );

      if (!porEnviar.length) {
        return this.calendario.resultadoExportacion(proveedor, 0, 0, 'ok', 'No hay eventos nuevos que enviar.');
      }

      let enviados = 0;
      let fallidos = 0;
      const lista = [...this._eventos.value];

      for (const evento of porEnviar) {
        const respuesta = await this.calendario.crearExterno(
          proveedor,
          this.calendario.aEventoExterno(evento),
        );
        const indice = lista.findIndex((item) => item.id === evento.id);
        if (indice === -1) {
          continue;
        }

        if (respuesta.ok) {
          enviados++;
          lista[indice] = {
            ...evento,
            idExterno: respuesta.id ?? evento.idExterno,
            calendarioExterno: proveedor,
            estadoSync: 'sincronizado',
            sincronizadoEn: new Date().toISOString(),
          };
        } else {
          fallidos++;
          lista[indice] = { ...evento, estadoSync: 'pendiente' };
          this.registro.aviso('Eventos', 'Un evento no se pudo exportar', {
            eventoId: evento.id,
            proveedor,
            codigo: respuesta.codigo,
          });
        }
      }

      await this.publicar(lista);
      return this.calendario.resultadoExportacion(proveedor, enviados, fallidos);
    });
  }

  /** Contenido de un archivo `.ics` con la agenda completa o con un evento. */
  exportarIcs(id?: string): string {
    const eventos = id
      ? this._eventos.value.filter((evento) => evento.id === id)
      : this._eventos.value.filter((evento) => evento.estado !== 'cancelado');
    return this.calendario.exportarIcs(eventos);
  }

  /** Nombre legible del proveedor, para los mensajes de la interfaz. */
  nombreProveedor(proveedor: ProveedorCalendario): string {
    return NOMBRES_PROVEEDOR[proveedor];
  }

  // --- Recordatorios ------------------------------------------------------

  /**
   * Reprograma los recordatorios de toda la agenda.
   *
   * Se llama al iniciar sesión y cuando el usuario cambia sus preferencias.
   * Sólo toca los eventos futuros: recorrer el historial completo en un
   * teléfono con cientos de eventos pasados gastaría tiempo de arranque sin
   * conseguir nada, porque ninguno de ellos puede generar un aviso.
   */
  async reprogramarTodos(): Promise<number> {
    const preferencias = this.perfil.preferencias();
    const ahora = Date.now();

    const futuros = this._eventos.value.filter(
      (evento) => Date.parse(evento.inicio) > ahora && evento.estado !== 'cancelado',
    );

    if (!futuros.length) {
      return 0;
    }

    await this.notificaciones.prepararLocales();

    const lista = [...this._eventos.value];
    let programados = 0;

    for (const evento of futuros) {
      const minutos = evento.recordatorios.length
        ? evento.recordatorios.map((item) => item.minutosAntes)
        : preferencias.minutosPorOmision;

      const resultado = await this.notificaciones.programarRecordatorios(
        evento,
        preferencias,
        minutos,
      );
      const indice = lista.findIndex((item) => item.id === evento.id);
      if (indice !== -1) {
        lista[indice] = { ...evento, recordatorios: resultado.recordatorios };
      }
      programados += resultado.recordatorios.length;
    }

    await this.publicar(lista);
    this.registro.info('Eventos', 'Recordatorios reprogramados', {
      eventos: futuros.length,
      recordatorios: programados,
    });
    return programados;
  }

  // --- Internos -----------------------------------------------------------

  private abrirCanalEnVivo(idUsuario: string): void {
    this.suscripcionEnVivo?.unsubscribe();
    this.tiempoReal.conectar(idUsuario);

    this.suscripcionEnVivo = this.tiempoReal.cambios$.subscribe((cambio) => {
      const antes = this._eventos.value;
      const despues = this.tiempoReal.aplicar(antes, cambio);
      if (despues === antes) {
        return;
      }
      // Se guarda, pero no se reemite: reemitir un cambio que acaba de llegar
      // haría que dos sesiones se mandaran el mismo mensaje sin parar.
      this._eventos.next(despues);
      void this.almacenamiento.guardar(despues);
    });
  }

  /** Programa los recordatorios de un evento y los deja anotados en él. */
  private async conRecordatorios(evento: Evento, minutos: number[]): Promise<Evento> {
    const resultado = await this.notificaciones.programarRecordatorios(
      evento,
      this.perfil.preferencias(),
      minutos,
    );
    return { ...evento, recordatorios: resultado.recordatorios };
  }

  private async programarLista(eventos: Evento[]): Promise<void> {
    const preferencias = this.perfil.preferencias();
    const lista = [...this._eventos.value];

    for (const evento of eventos) {
      const resultado = await this.notificaciones.programarRecordatorios(
        evento,
        preferencias,
        preferencias.minutosPorOmision,
      );
      const indice = lista.findIndex((item) => item.id === evento.id);
      if (indice !== -1) {
        lista[indice] = { ...lista[indice], recordatorios: resultado.recordatorios };
      }
    }

    await this.publicar(lista);
  }

  private async publicar(eventos: Evento[]): Promise<void> {
    this._eventos.next(eventos);
    await this.almacenamiento.guardar(eventos);
  }

  /** Convierte un evento del formato neutro al modelo de la aplicación. */
  private desdeExterno(externo: EventoExterno, proveedor: ProveedorCalendario): Evento {
    const ahora = new Date().toISOString();
    const { inicio, fin } = this.rangoValido(externo.inicio, externo.fin);

    return {
      id: this.nuevoId(),
      titulo: externo.titulo,
      descripcion: externo.descripcion,
      inicio,
      fin,
      todoElDia: externo.todoElDia,
      lugar: externo.lugar
        ? { nombre: externo.lugar, direccion: '', coordenadas: null, detalle: null }
        : null,
      foto: null,
      estado: this.estadoSegunFecha(inicio, fin, 'programado'),
      asistire: true,
      asistentes: externo.asistentes,
      etiquetas: ['importado'],
      recordatorios: [],
      origen: proveedor as OrigenEvento,
      idExterno: externo.id,
      calendarioExterno: proveedor,
      idRemoto: null,
      estadoSync: 'importado',
      creadoEn: ahora,
      actualizadoEn: externo.actualizadoEn ?? ahora,
      sincronizadoEn: ahora,
      version: 1,
    };
  }

  /**
   * Garantiza que el fin no quede antes del inicio.
   *
   * Un rango invertido no es una curiosidad: Google Calendar devuelve 400 y
   * Outlook crea el evento con duración cero, y en ambos casos el usuario sólo
   * ve "no se pudo exportar". Se corrige aquí, una vez, en lugar de confiar en
   * que todos los formularios validen bien.
   */
  private rangoValido(inicioCrudo: string, finCrudo: string): { inicio: string; fin: string } {
    const marcaInicio = Date.parse(inicioCrudo);
    const inicio = Number.isFinite(marcaInicio)
      ? new Date(marcaInicio).toISOString()
      : new Date().toISOString();

    const marcaFin = Date.parse(finCrudo);
    const fin =
      Number.isFinite(marcaFin) && marcaFin > Date.parse(inicio)
        ? new Date(marcaFin).toISOString()
        : new Date(Date.parse(inicio) + 3_600_000).toISOString();

    return { inicio, fin };
  }

  /** Deriva el estado del evento de sus fechas, salvo que esté cancelado. */
  private estadoSegunFecha(inicio: string, fin: string, anterior: EstadoEvento): EstadoEvento {
    if (anterior === 'cancelado') {
      return 'cancelado';
    }
    const ahora = Date.now();
    if (Date.parse(fin) < ahora) {
      return 'finalizado';
    }
    if (Date.parse(inicio) <= ahora) {
      return 'en-curso';
    }
    return 'programado';
  }

  private conEstadoRecalculado(evento: Evento): Evento {
    const estado = this.estadoSegunFecha(evento.inicio, evento.fin, evento.estado);
    return estado === evento.estado ? evento : { ...evento, estado };
  }

  private esHoy(evento: Evento): boolean {
    const hoy = new Date();
    const inicio = new Date(evento.inicio);
    return (
      inicio.getFullYear() === hoy.getFullYear() &&
      inicio.getMonth() === hoy.getMonth() &&
      inicio.getDate() === hoy.getDate()
    );
  }

  private correosValidos(correos: string[]): string[] {
    return [
      ...new Set(
        (correos ?? [])
          .map((correo) => (correo ?? '').trim().toLowerCase())
          .filter((correo) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)),
      ),
    ];
  }

  private etiquetasValidas(etiquetas: string[]): string[] {
    return [
      ...new Set(
        (etiquetas ?? [])
          .map((etiqueta) => (etiqueta ?? '').trim())
          .filter((etiqueta) => etiqueta.length > 0 && etiqueta.length <= 24),
      ),
    ].slice(0, 6);
  }

  private fechaLegible(iso: string): string {
    return new Date(iso).toLocaleString('es-CL', {
      day: '2-digit',
      month: 'long',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  private nuevoId(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return `${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`;
  }
}
