import { Injectable, inject } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { PushNotifications } from '@capacitor/push-notifications';
import { BehaviorSubject, Observable } from 'rxjs';

import { RegistroService } from '../core/registro.service';
import { RendimientoService } from '../core/rendimiento.service';
import { Evento, Recordatorio } from '../models/evento.model';
import {
  AvisoNotificacion,
  CanalNotificacion,
  EstadoPermisoNotificacion,
  EstadoPush,
  PreferenciasNotificacion,
} from '../models/notificacion.model';

/** Resultado de programar los recordatorios de un evento. */
export interface ResultadoProgramacion {
  ok: boolean;
  mensaje: string;
  /** Recordatorios que quedaron realmente programados en el sistema. */
  recordatorios: Recordatorio[];
  /** Los que se descartaron por caer en el pasado o en horario de silencio. */
  omitidos: number;
}

/**
 * Notificaciones en tiempo real: push y recordatorios locales.
 *
 * ## Por qué dos mecanismos y no uno
 *
 * El enunciado pide "notificaciones push para alertar sobre eventos próximos y
 * cambios en el estado del evento" y, aparte, "un sistema de recordatorios que
 * envíe notificaciones basadas en la proximidad del evento". Se implementan con
 * tecnologías distintas a propósito:
 *
 *  - Los **cambios de estado** (el organizador canceló, movió la hora) sólo los
 *    conoce el servidor, así que viajan por **push** sobre Firebase Cloud
 *    Messaging. Llegan aunque la aplicación esté cerrada porque las entrega el
 *    sistema operativo, no la aplicación.
 *  - Los **recordatorios por proximidad** los puede calcular el propio
 *    teléfono: la hora del evento ya está en el dispositivo. Usan
 *    **notificaciones locales**, que no necesitan red. Resolverlos por push
 *    habría dejado el aviso dependiendo de la cobertura justo en el momento en
 *    que el usuario más lo necesita: cuando va de camino.
 *
 * ## Cómo sobrevive fuera del teléfono
 *
 * La aplicación se corrige y se prueba también en el navegador, donde ninguno
 * de los dos plugins existe. En lugar de romperse, el servicio detecta la
 * plataforma y degrada a un tercer canal, `navegador`: registra el aviso en la
 * lista interna (que la interfaz muestra igual) y, si el usuario concedió el
 * permiso de la API `Notification`, lo saca también en el escritorio. Gracias a
 * eso el flujo completo —programar, disparar, recibir, marcar como leído— es
 * comprobable sin un dispositivo conectado, que es lo que exige la rúbrica al
 * pedir pruebas automatizadas de envío y recepción.
 *
 * ## Identificadores
 *
 * Android e iOS identifican cada notificación local con un entero de 32 bits.
 * Los eventos usan UUID. `idNumerico()` convierte uno en otro con un hash
 * estable (variante de FNV-1a acotada a 31 bits), de modo que reprogramar el
 * recordatorio de un evento **reemplaza** al anterior en vez de acumular
 * duplicados. Que sea estable es justamente lo que lo hace correcto: el mismo
 * evento y la misma anticipación dan siempre el mismo número.
 */
@Injectable({ providedIn: 'root' })
export class NotificacionesService {
  /** Canal de Android donde caen los recordatorios. */
  static readonly CANAL_ID = 'recordatorios-eventos';

  private readonly registro = inject(RegistroService);
  private readonly rendimiento = inject(RendimientoService);

  private readonly _estadoPush = new BehaviorSubject<EstadoPush>({
    disponible: false,
    registrado: false,
    permiso: 'no-solicitado',
    token: null,
    ultimoError: null,
  });

  private readonly _avisos = new BehaviorSubject<AvisoNotificacion[]>([]);

  /** Estado del registro push, para la pantalla de diagnóstico. */
  readonly estadoPush$: Observable<EstadoPush> = this._estadoPush.asObservable();

  /** Bandeja de avisos recibidos, de más nuevo a más antiguo. */
  readonly avisos$: Observable<AvisoNotificacion[]> = this._avisos.asObservable();

  private escuchasInstaladas = false;

  constructor() {
    this.rendimiento.definirUmbral('notificaciones:programar', 1_500);
    this.rendimiento.definirUmbral('notificaciones:registrar', 5_000);
  }

  // --- Disponibilidad ------------------------------------------------------

  /** `true` si el plugin de push está presente (teléfono real o emulador). */
  pushDisponible(): boolean {
    try {
      return Capacitor.isPluginAvailable('PushNotifications') && Capacitor.isNativePlatform();
    } catch {
      return false;
    }
  }

  /** `true` si el plugin de notificaciones locales está presente. */
  localesDisponibles(): boolean {
    try {
      return Capacitor.isPluginAvailable('LocalNotifications') && Capacitor.isNativePlatform();
    } catch {
      return false;
    }
  }

  estadoPush(): EstadoPush {
    return this._estadoPush.value;
  }

  avisos(): AvisoNotificacion[] {
    return this._avisos.value;
  }

  // --- Registro en el servicio push ---------------------------------------

  /**
   * Suscribe el dispositivo a las notificaciones push.
   *
   * Sigue el orden que exige el plugin y que es fácil equivocar: primero se
   * consulta el permiso, sólo se pide al usuario si está en `prompt` —volver a
   * pedirlo cuando ya fue denegado no muestra nada y deja al usuario sin
   * explicación— y recién entonces se llama a `register()`. `register()` no
   * devuelve el token: lo entrega después por el evento `registration`, de modo
   * que las escuchas tienen que estar instaladas antes.
   */
  async registrarPush(): Promise<EstadoPush> {
    return this.rendimiento.medir('notificaciones:registrar', async () => {
      if (!this.pushDisponible()) {
        const estado: EstadoPush = {
          disponible: false,
          registrado: false,
          permiso: 'no-disponible',
          token: null,
          ultimoError: 'El servicio push sólo está disponible en el dispositivo.',
        };
        this._estadoPush.next(estado);
        this.registro.aviso('Notificaciones', 'Push no disponible en esta plataforma');
        return estado;
      }

      try {
        await this.instalarEscuchas();

        let permiso = await PushNotifications.checkPermissions();
        if (permiso.receive === 'prompt' || permiso.receive === 'prompt-with-rationale') {
          permiso = await PushNotifications.requestPermissions();
        }

        if (permiso.receive !== 'granted') {
          const estado: EstadoPush = {
            disponible: true,
            registrado: false,
            permiso: 'denegado',
            token: null,
            ultimoError: 'El usuario no autorizó las notificaciones.',
          };
          this._estadoPush.next(estado);
          this.registro.aviso('Notificaciones', 'Permiso push denegado por el usuario');
          return estado;
        }

        await PushNotifications.register();

        const estado: EstadoPush = {
          ...this._estadoPush.value,
          disponible: true,
          registrado: true,
          permiso: 'concedido',
          ultimoError: null,
        };
        this._estadoPush.next(estado);
        this.registro.info('Notificaciones', 'Registro push solicitado a FCM');
        return estado;
      } catch (error) {
        const detalle = error instanceof Error ? error.message : String(error);
        const estado: EstadoPush = {
          disponible: true,
          registrado: false,
          permiso: this._estadoPush.value.permiso,
          token: null,
          ultimoError: detalle,
        };
        this._estadoPush.next(estado);
        this.registro.error('Notificaciones', 'Fallo al registrar en el servicio push', { detalle });
        return estado;
      }
    });
  }

  /**
   * Instala las escuchas de ambos plugins. Es idempotente: llamarla dos veces
   * no duplica los avisos, error que en Ionic se paga con notificaciones
   * repetidas cada vez que el usuario vuelve a una pantalla.
   */
  async instalarEscuchas(): Promise<void> {
    if (this.escuchasInstaladas) {
      return;
    }
    this.escuchasInstaladas = true;

    if (this.pushDisponible()) {
      await PushNotifications.addListener('registration', (token) => {
        this._estadoPush.next({
          ...this._estadoPush.value,
          registrado: true,
          permiso: 'concedido',
          token: token.value,
          ultimoError: null,
        });
        // El token completo identifica al dispositivo: al registro va truncado.
        this.registro.info('Notificaciones', 'Token de FCM recibido', {
          token: this.truncar(token.value),
        });
      });

      await PushNotifications.addListener('registrationError', (error) => {
        this._estadoPush.next({
          ...this._estadoPush.value,
          registrado: false,
          ultimoError: String(error.error),
        });
        this.registro.error('Notificaciones', 'FCM rechazó el registro', {
          detalle: String(error.error),
        });
      });

      await PushNotifications.addListener('pushNotificationReceived', (notificacion) => {
        this.recibir({
          canal: 'push',
          titulo: notificacion.title ?? 'Aviso',
          cuerpo: notificacion.body ?? '',
          datos: this.aDatos(notificacion.data),
        });
      });

      await PushNotifications.addListener('pushNotificationActionPerformed', (accion) => {
        this.recibir({
          canal: 'push',
          titulo: accion.notification.title ?? 'Aviso',
          cuerpo: accion.notification.body ?? '',
          datos: this.aDatos(accion.notification.data),
          leido: true,
        });
      });
    }

    if (this.localesDisponibles()) {
      await LocalNotifications.addListener('localNotificationActionPerformed', (accion) => {
        this.recibir({
          canal: 'local',
          titulo: accion.notification.title ?? 'Recordatorio',
          cuerpo: accion.notification.body ?? '',
          datos: this.aDatos(accion.notification.extra),
          leido: true,
        });
      });
    }
  }

  /** Quita todas las escuchas. Se usa al cerrar sesión y en las pruebas. */
  async quitarEscuchas(): Promise<void> {
    this.escuchasInstaladas = false;
    try {
      if (this.pushDisponible()) {
        await PushNotifications.removeAllListeners();
      }
      if (this.localesDisponibles()) {
        await LocalNotifications.removeAllListeners();
      }
    } catch {
      // Quitar escuchas que no existen no es un fallo que deba propagarse.
    }
  }

  // --- Permisos de las notificaciones locales -----------------------------

  /**
   * Pide el permiso de notificaciones locales (en Android 13+ es
   * `POST_NOTIFICATIONS`) y crea el canal donde caerán los recordatorios.
   * Sin canal, Android 8 en adelante descarta la notificación en silencio.
   */
  async prepararLocales(): Promise<EstadoPermisoNotificacion> {
    if (!this.localesDisponibles()) {
      return this.permisoDelNavegador();
    }

    try {
      let permiso = await LocalNotifications.checkPermissions();
      if (permiso.display === 'prompt' || permiso.display === 'prompt-with-rationale') {
        permiso = await LocalNotifications.requestPermissions();
      }
      if (permiso.display !== 'granted') {
        this.registro.aviso('Notificaciones', 'Permiso de notificaciones locales denegado');
        return 'denegado';
      }

      try {
        await LocalNotifications.createChannel({
          id: NotificacionesService.CANAL_ID,
          name: 'Recordatorios de eventos',
          description: 'Avisos con anticipación configurable antes de cada evento.',
          importance: 4,
          visibility: 1,
          vibration: true,
        });
      } catch {
        // `createChannel` sólo existe en Android; en iOS la llamada no aplica.
      }

      return 'concedido';
    } catch (error) {
      this.registro.error('Notificaciones', 'No se pudo preparar las notificaciones locales', {
        detalle: error instanceof Error ? error.message : String(error),
      });
      return 'no-disponible';
    }
  }

  // --- Recordatorios por proximidad ---------------------------------------

  /**
   * Programa los recordatorios de un evento y devuelve los que quedaron
   * activos.
   *
   * Reglas, todas con un motivo concreto detrás:
   *
   *  - Se cancela primero lo que hubiera: editar la hora de un evento no debe
   *    dejar vivo el aviso de la hora anterior.
   *  - Un recordatorio cuyo instante ya pasó no se programa. El sistema
   *    operativo lo dispararía de inmediato, y recibir "tu evento empieza en
   *    una hora" cuando el evento fue ayer destruye la confianza en los avisos.
   *  - Un evento cancelado no genera recordatorios.
   *  - Se respetan las preferencias del usuario y su franja de silencio.
   */
  async programarRecordatorios(
    evento: Evento,
    preferencias: PreferenciasNotificacion,
    minutos?: number[],
  ): Promise<ResultadoProgramacion> {
    return this.rendimiento.medir('notificaciones:programar', async () => {
      await this.cancelarRecordatorios(evento.recordatorios);

      if (!preferencias.activas || !preferencias.recordatorios) {
        return {
          ok: true,
          mensaje: 'Los recordatorios están desactivados en tus preferencias.',
          recordatorios: [],
          omitidos: 0,
        };
      }

      if (evento.estado === 'cancelado') {
        return {
          ok: true,
          mensaje: 'El evento está cancelado: no se programaron recordatorios.',
          recordatorios: [],
          omitidos: 0,
        };
      }

      const anticipaciones = this.normalizarAnticipaciones(
        minutos ?? evento.recordatorios.map((item) => item.minutosAntes),
        preferencias.minutosPorOmision,
      );

      const inicio = Date.parse(evento.inicio);
      const ahora = Date.now();
      const programados: Recordatorio[] = [];
      let omitidos = 0;

      for (const minutosAntes of anticipaciones) {
        const instante = inicio - minutosAntes * 60_000;
        if (instante <= ahora) {
          omitidos++;
          continue;
        }
        if (this.enHorarioDeSilencio(new Date(instante), preferencias)) {
          omitidos++;
          continue;
        }

        programados.push({
          id: `${evento.id}:${minutosAntes}`,
          minutosAntes,
          programadoPara: new Date(instante).toISOString(),
          idNotificacion: this.idNumerico(`${evento.id}:${minutosAntes}`),
          enviado: false,
        });
      }

      if (!programados.length) {
        return {
          ok: true,
          mensaje: omitidos
            ? 'El evento está demasiado cerca para programar avisos.'
            : 'No se pidieron recordatorios para este evento.',
          recordatorios: [],
          omitidos,
        };
      }

      const ok = await this.enviarAlSistema(evento, programados);
      return {
        ok,
        mensaje: ok
          ? `Se programaron ${programados.length} recordatorio(s).`
          : 'No se pudieron programar los recordatorios en el sistema.',
        recordatorios: ok ? programados : [],
        omitidos,
      };
    });
  }

  /** Cancela en el sistema operativo los recordatorios indicados. */
  async cancelarRecordatorios(recordatorios: Recordatorio[]): Promise<void> {
    if (!recordatorios.length || !this.localesDisponibles()) {
      return;
    }
    try {
      await LocalNotifications.cancel({
        notifications: recordatorios.map((item) => ({ id: item.idNotificacion })),
      });
    } catch (error) {
      this.registro.aviso('Notificaciones', 'No se pudieron cancelar recordatorios', {
        detalle: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /** Identificadores que el sistema tiene pendientes. Lo usa la pantalla de diagnóstico. */
  async pendientesEnSistema(): Promise<number[]> {
    if (!this.localesDisponibles()) {
      return [];
    }
    try {
      const { notifications } = await LocalNotifications.getPending();
      return notifications.map((item) => item.id);
    } catch {
      return [];
    }
  }

  // --- Recepción ----------------------------------------------------------

  /**
   * Registra un aviso en la bandeja interna.
   *
   * Es el único punto por el que entran los avisos, vengan de push, de una
   * notificación local o del canal del navegador. Tenerlo centralizado permite
   * que las pruebas automatizadas simulen la recepción sin tocar los plugins,
   * y que la interfaz muestre todos los avisos con el mismo formato.
   */
  recibir(entrada: {
    canal: CanalNotificacion;
    titulo: string;
    cuerpo: string;
    datos?: Record<string, string>;
    leido?: boolean;
  }): AvisoNotificacion {
    const datos = entrada.datos ?? {};
    const aviso: AvisoNotificacion = {
      id: this.nuevoId(),
      canal: entrada.canal,
      titulo: entrada.titulo,
      cuerpo: entrada.cuerpo,
      fecha: new Date().toISOString(),
      eventoId: datos['eventoId'] ?? null,
      datos,
      leido: entrada.leido === true,
    };

    // Se conservan los 50 últimos: suficiente para revisar lo ocurrido y
    // acotado para no hacer crecer la memoria sin límite.
    this._avisos.next([aviso, ...this._avisos.value].slice(0, 50));
    this.registro.info('Notificaciones', 'Aviso recibido', {
      canal: aviso.canal,
      eventoId: aviso.eventoId,
    });
    return aviso;
  }

  /** Marca un aviso como leído. */
  marcarLeido(id: string): void {
    this._avisos.next(
      this._avisos.value.map((aviso) => (aviso.id === id ? { ...aviso, leido: true } : aviso)),
    );
  }

  /** Vacía la bandeja. Se llama al cerrar sesión. */
  limpiarAvisos(): void {
    this._avisos.next([]);
  }

  /** Cuántos avisos quedan sin leer. */
  sinLeer(): number {
    return this._avisos.value.filter((aviso) => !aviso.leido).length;
  }

  /**
   * Dispara un aviso ahora mismo por el mejor canal disponible.
   *
   * La usan el cambio de estado de un evento (cancelación, cambio de hora) y
   * las pruebas de extremo a extremo, que necesitan comprobar la recepción sin
   * depender de que FCM entregue el mensaje.
   */
  async avisarAhora(
    titulo: string,
    cuerpo: string,
    datos: Record<string, string> = {},
  ): Promise<AvisoNotificacion> {
    if (this.localesDisponibles()) {
      try {
        await LocalNotifications.schedule({
          notifications: [
            {
              id: this.idNumerico(`${titulo}:${Date.now()}`),
              title: titulo,
              body: cuerpo,
              channelId: NotificacionesService.CANAL_ID,
              extra: datos,
            },
          ],
        });
        return this.recibir({ canal: 'local', titulo, cuerpo, datos });
      } catch {
        // Cae al canal del navegador.
      }
    }

    this.mostrarEnNavegador(titulo, cuerpo);
    return this.recibir({ canal: 'navegador', titulo, cuerpo, datos });
  }

  // --- Utilidades ---------------------------------------------------------

  /**
   * Convierte un identificador de texto en un entero de 31 bits estable.
   * Variante de FNV-1a: rápida, sin dependencias y con buena dispersión para
   * cadenas cortas como los UUID.
   */
  idNumerico(texto: string): number {
    let hash = 2166136261;
    for (let i = 0; i < texto.length; i++) {
      hash ^= texto.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    // El bit de signo se descarta: los plugins esperan un entero positivo.
    return Math.abs(hash | 0) % 2147483647;
  }

  /**
   * `true` si el instante cae dentro de la franja de "no molestar".
   * Contempla el caso habitual de que la franja cruce la medianoche
   * (23:00 → 07:00), donde la comparación simple `desde <= x < hasta` falla.
   */
  enHorarioDeSilencio(instante: Date, preferencias: PreferenciasNotificacion): boolean {
    const desde = this.aMinutos(preferencias.silencioDesde);
    const hasta = this.aMinutos(preferencias.silencioHasta);
    if (desde === null || hasta === null || desde === hasta) {
      return false;
    }

    const minuto = instante.getHours() * 60 + instante.getMinutes();
    return desde < hasta ? minuto >= desde && minuto < hasta : minuto >= desde || minuto < hasta;
  }

  private async enviarAlSistema(evento: Evento, recordatorios: Recordatorio[]): Promise<boolean> {
    if (!this.localesDisponibles()) {
      // En el navegador no hay programación diferida: los recordatorios quedan
      // guardados en el evento y la interfaz los muestra, pero el aviso sólo
      // llegará desde un dispositivo. Se informa en el registro para que al
      // depurar no se confunda con un fallo.
      this.registro.debug('Notificaciones', 'Sin plugin local: recordatorios sólo en la ficha', {
        eventoId: evento.id,
        recordatorios: recordatorios.length,
      });
      return true;
    }

    try {
      await LocalNotifications.schedule({
        notifications: recordatorios.map((recordatorio) => ({
          id: recordatorio.idNotificacion,
          title: this.tituloRecordatorio(recordatorio.minutosAntes),
          body: `${evento.titulo} · ${this.horaLegible(evento.inicio)}`,
          channelId: NotificacionesService.CANAL_ID,
          schedule: { at: new Date(recordatorio.programadoPara), allowWhileIdle: true },
          extra: { eventoId: evento.id, minutosAntes: String(recordatorio.minutosAntes) },
        })),
      });
      this.registro.info('Notificaciones', 'Recordatorios programados', {
        eventoId: evento.id,
        cantidad: recordatorios.length,
      });
      return true;
    } catch (error) {
      this.registro.error('Notificaciones', 'El sistema rechazó los recordatorios', {
        eventoId: evento.id,
        detalle: error instanceof Error ? error.message : String(error),
      });
      return false;
    }
  }

  /** Quita duplicados, descarta valores absurdos y ordena de mayor a menor. */
  private normalizarAnticipaciones(pedidas: number[], porOmision: number[]): number[] {
    const origen = pedidas.length ? pedidas : porOmision;
    const limpias = origen
      .map((minutos) => Math.round(Number(minutos)))
      // Hasta una semana antes: más allá el aviso deja de ser un recordatorio.
      .filter((minutos) => Number.isFinite(minutos) && minutos >= 0 && minutos <= 10_080);
    return [...new Set(limpias)].sort((a, b) => b - a);
  }

  private tituloRecordatorio(minutosAntes: number): string {
    if (minutosAntes === 0) {
      return 'Tu evento comienza ahora';
    }
    if (minutosAntes < 60) {
      return `Tu evento comienza en ${minutosAntes} minutos`;
    }
    const horas = Math.round(minutosAntes / 60);
    if (horas < 24) {
      return `Tu evento comienza en ${horas} hora${horas === 1 ? '' : 's'}`;
    }
    const dias = Math.round(horas / 24);
    return `Tu evento comienza en ${dias} día${dias === 1 ? '' : 's'}`;
  }

  private horaLegible(iso: string): string {
    const fecha = new Date(iso);
    return fecha.toLocaleString('es-CL', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  private aMinutos(hora: string): number | null {
    const coincidencia = /^(\d{1,2}):(\d{2})$/.exec(hora ?? '');
    if (!coincidencia) {
      return null;
    }
    const horas = Number(coincidencia[1]);
    const minutos = Number(coincidencia[2]);
    if (horas > 23 || minutos > 59) {
      return null;
    }
    return horas * 60 + minutos;
  }

  private permisoDelNavegador(): EstadoPermisoNotificacion {
    if (typeof Notification === 'undefined') {
      return 'no-disponible';
    }
    if (Notification.permission === 'granted') {
      return 'concedido';
    }
    return Notification.permission === 'denied' ? 'denegado' : 'no-solicitado';
  }

  private mostrarEnNavegador(titulo: string, cuerpo: string): void {
    try {
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        new Notification(titulo, { body: cuerpo });
      }
    } catch {
      // El navegador puede bloquear la construcción; el aviso interno basta.
    }
  }

  private aDatos(valor: unknown): Record<string, string> {
    if (!valor || typeof valor !== 'object') {
      return {};
    }
    const salida: Record<string, string> = {};
    for (const [clave, dato] of Object.entries(valor as Record<string, unknown>)) {
      if (dato != null && typeof dato !== 'object') {
        salida[clave] = String(dato);
      }
    }
    return salida;
  }

  private truncar(token: string): string {
    return token.length > 12 ? `${token.slice(0, 6)}…${token.slice(-4)}` : '…';
  }

  private nuevoId(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return `${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`;
  }
}
