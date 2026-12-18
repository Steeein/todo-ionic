import { ComponentFixture, TestBed } from '@angular/core/testing';
import { RouterModule } from '@angular/router';
import {
  ActionSheetController,
  AlertController,
  ModalController,
  ToastController,
} from '@ionic/angular/lazy';
import { BehaviorSubject } from 'rxjs';
import { vi } from 'vitest';

import { AccesibilidadService } from '../core/accesibilidad.service';
import { Evento } from '../models/evento.model';
import { AvisoNotificacion } from '../models/notificacion.model';
import { CompartirService } from '../services/compartir.service';
import { EventoService } from '../services/evento.service';
import { LugarService } from '../services/lugar.service';
import { NotificacionesService } from '../services/notificaciones.service';
import { SincronizacionService } from '../services/sincronizacion.service';
import { crearEvento, crearLugar, crearRecordatorio, crearUbicacion } from '../testing/fabricas';
import { EventosPageModule } from './eventos.module';
import { EventosPage } from './eventos.page';

/**
 * Pruebas de la pantalla de la agenda.
 *
 * Los servicios se sustituyen por dobles: lo que se prueba aquí no es la
 * lógica de la agenda —que ya tiene su propia suite— sino las decisiones de
 * interfaz y de accesibilidad que toma la pantalla:
 *
 *  - que cada distintivo lleve **texto además de color**, porque quien no
 *    distingue el verde del rojo tiene que poder leer "cancelado";
 *  - que cada operación que cambia algo **se anuncie** a los lectores de
 *    pantalla, ya que el aviso visual de Ionic es invisible para ellos;
 *  - que la tarjeta tenga un resumen accesible completo, y no un montón de
 *    iconos sueltos.
 */
describe('EventosPage', () => {
  let componente: EventosPage;
  let fixture: ComponentFixture<EventosPage>;

  const eventos$ = new BehaviorSubject<Evento[]>([]);
  const avisos$ = new BehaviorSubject<AvisoNotificacion[]>([]);

  const eventoService = {
    eventos$,
    inicializar: vi.fn().mockResolvedValue(undefined),
    resumen: vi.fn(() => ({
      total: 0,
      proximos: 0,
      hoy: 0,
      pendientesDeSincronizar: 0,
      conRecordatorio: 0,
    })),
    filtrar: vi.fn(() => [] as Evento[]),
    buscar: vi.fn(),
    agregar: vi.fn(),
    actualizar: vi.fn().mockResolvedValue(null),
    alternarAsistencia: vi.fn().mockResolvedValue(undefined),
    cancelar: vi.fn().mockResolvedValue(undefined),
    eliminar: vi.fn().mockResolvedValue(undefined),
    cambiarRecordatorios: vi.fn(),
    reprogramarTodos: vi.fn().mockResolvedValue(0),
  };

  const notificaciones = {
    avisos$,
    instalarEscuchas: vi.fn().mockResolvedValue(undefined),
    sinLeer: vi.fn(() => 0),
  };

  const compartir = {
    hojaDisponible: vi.fn(() => true),
    compartir: vi.fn(),
    compartirEn: vi.fn(),
    copiar: vi.fn(),
    textoDe: vi.fn(() => 'texto del evento'),
  };

  const lugares = { recomendarSimilares: vi.fn(() => []) };
  const sincronizacion = {
    estadoConexion: vi.fn().mockResolvedValue({ enLinea: true, tipo: 'wifi' }),
  };
  const accesibilidad = { anunciar: vi.fn() };

  const presentar = vi.fn().mockResolvedValue(undefined);
  const controlador = { create: vi.fn() };
  const modalCtrl = { create: vi.fn() };

  beforeEach(async () => {
    vi.clearAllMocks();
    eventos$.next([]);
    avisos$.next([]);
    eventoService.filtrar.mockReturnValue([]);
    eventoService.resumen.mockReturnValue({
      total: 0,
      proximos: 0,
      hoy: 0,
      pendientesDeSincronizar: 0,
      conRecordatorio: 0,
    });
    notificaciones.sinLeer.mockReturnValue(0);
    compartir.hojaDisponible.mockReturnValue(true);
    sincronizacion.estadoConexion.mockResolvedValue({ enLinea: true, tipo: 'wifi' });
    controlador.create.mockResolvedValue({ present: presentar });
    modalCtrl.create.mockResolvedValue({
      present: presentar,
      onWillDismiss: vi.fn().mockResolvedValue({ role: 'cancel', data: undefined }),
    });

    await TestBed.configureTestingModule({
      imports: [EventosPageModule, RouterModule.forRoot([])],
      providers: [
        { provide: EventoService, useValue: eventoService },
        { provide: NotificacionesService, useValue: notificaciones },
        { provide: CompartirService, useValue: compartir },
        { provide: LugarService, useValue: lugares },
        { provide: SincronizacionService, useValue: sincronizacion },
        { provide: AccesibilidadService, useValue: accesibilidad },
        { provide: ModalController, useValue: modalCtrl },
        { provide: ToastController, useValue: controlador },
        { provide: AlertController, useValue: controlador },
        { provide: ActionSheetController, useValue: controlador },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(EventosPage);
    componente = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('se crea', () => {
    expect(componente).toBeTruthy();
  });

  describe('carga y estado', () => {
    it('inicializa la agenda y las escuchas de notificaciones al abrir', async () => {
      await componente.ngOnInit();

      expect(eventoService.inicializar).toHaveBeenCalled();
      expect(notificaciones.instalarEscuchas).toHaveBeenCalled();
    });

    it('muestra los eventos que publica el servicio', () => {
      eventos$.next([crearEvento({ titulo: 'Defensa de título' })]);

      expect(componente.eventos).toHaveLength(1);
    });

    it('refleja los avisos sin leer', () => {
      notificaciones.sinLeer.mockReturnValue(3);
      avisos$.next([]);

      expect(componente.avisosSinLeer).toBe(3);
    });

    it('consulta el estado de la conexión', async () => {
      sincronizacion.estadoConexion.mockResolvedValue({ enLinea: false, tipo: 'none' });

      await componente.ngOnInit();

      expect(componente.conexion.enLinea).toBe(false);
    });

    it('el filtro inicial son los próximos', () => {
      expect(componente.filtro).toBe('proximos');
    });

    it('cambiar el filtro lo anuncia al lector de pantalla', () => {
      componente.cambiarFiltro('pasados');

      expect(componente.filtro).toBe('pasados');
      expect(accesibilidad.anunciar).toHaveBeenCalledWith(expect.stringContaining('pasados'));
    });

    it('un filtro inválido vuelve a los próximos', () => {
      componente.cambiarFiltro(null);

      expect(componente.filtro).toBe('proximos');
    });

    it('la lista visible la decide el servicio con el filtro y la búsqueda', () => {
      componente.filtro = 'hoy';
      componente.busqueda = 'taller';

      void componente.visibles;

      expect(eventoService.filtrar).toHaveBeenCalledWith('hoy', 'taller');
    });

    it('refrescar vuelve a programar los recordatorios', async () => {
      const completar = vi.fn();

      await componente.refrescar({ target: { complete: completar } } as unknown as CustomEvent);

      expect(eventoService.reprogramarTodos).toHaveBeenCalled();
      expect(completar).toHaveBeenCalled();
    });
  });

  describe('alta y edición', () => {
    it('no crea nada si el usuario cierra el formulario', async () => {
      await componente.nuevoEvento();

      expect(eventoService.agregar).not.toHaveBeenCalled();
    });

    it('crea el evento cuando el formulario se guarda', async () => {
      modalCtrl.create.mockResolvedValue({
        present: presentar,
        onWillDismiss: vi.fn().mockResolvedValue({
          role: 'guardar',
          data: { titulo: 'Nuevo', minutosRecordatorio: [60] },
        }),
      });
      eventoService.agregar.mockResolvedValue(
        crearEvento({ recordatorios: [crearRecordatorio()] }),
      );

      await componente.nuevoEvento();

      expect(eventoService.agregar).toHaveBeenCalled();
      expect(accesibilidad.anunciar).toHaveBeenCalledWith(
        expect.stringContaining('recordatorio'),
        false,
      );
    });

    it('avisa de otro modo cuando el evento queda sin recordatorios', async () => {
      modalCtrl.create.mockResolvedValue({
        present: presentar,
        onWillDismiss: vi.fn().mockResolvedValue({ role: 'guardar', data: { titulo: 'Nuevo' } }),
      });
      eventoService.agregar.mockResolvedValue(crearEvento({ recordatorios: [] }));

      await componente.nuevoEvento();

      expect(accesibilidad.anunciar).toHaveBeenCalledWith(
        'Evento guardado en el dispositivo.',
        false,
      );
    });

    it('editar pasa el evento al formulario', async () => {
      const evento = crearEvento();

      await componente.editar(evento);

      expect(modalCtrl.create).toHaveBeenCalledWith(
        expect.objectContaining({ componentProps: { evento } }),
      );
    });

    it('alternar asistencia informa el resultado en palabras', async () => {
      const evento = crearEvento({ titulo: 'Taller' });
      eventoService.buscar.mockReturnValue({ ...evento, asistire: false });

      await componente.alternarAsistencia(evento);

      expect(eventoService.alternarAsistencia).toHaveBeenCalledWith(evento.id);
      expect(accesibilidad.anunciar).toHaveBeenCalledWith(
        expect.stringContaining('Ya no asistirás'),
        false,
      );
    });
  });

  describe('compartir', () => {
    it('usa la hoja del sistema cuando está disponible', async () => {
      compartir.compartir.mockResolvedValue({ ok: true, mensaje: 'Compartido.', via: 'nativa' });

      await componente.compartir(crearEvento());

      expect(compartir.compartir).toHaveBeenCalled();
      expect(controlador.create).not.toHaveBeenCalledWith(
        expect.objectContaining({ header: 'Compartir en' }),
      );
    });

    it('ofrece las redes una a una cuando no hay hoja del sistema', async () => {
      compartir.hojaDisponible.mockReturnValue(false);

      await componente.compartir(crearEvento());

      expect(controlador.create).toHaveBeenCalledWith(
        expect.objectContaining({ header: 'Compartir en' }),
      );
    });

    it('también ofrece las redes si la hoja no pudo hacer nada', async () => {
      compartir.compartir.mockResolvedValue({ ok: false, mensaje: 'No se pudo.', via: 'ninguna' });

      await componente.compartir(crearEvento());

      expect(controlador.create).toHaveBeenCalledWith(
        expect.objectContaining({ header: 'Compartir en' }),
      );
    });

    it('compartir en una red informa el resultado', async () => {
      compartir.compartirEn.mockResolvedValue({ ok: true, mensaje: 'Se abrió telegram.', via: 'red' });

      await componente.compartirEn('telegram', crearEvento());

      expect(accesibilidad.anunciar).toHaveBeenCalledWith('Se abrió telegram.', false);
    });

    it('copiar el texto informa el resultado', async () => {
      compartir.copiar.mockResolvedValue({
        ok: true,
        mensaje: 'Se copió el evento al portapapeles.',
        via: 'portapapeles',
      });

      await componente.copiar(crearEvento());

      expect(compartir.textoDe).toHaveBeenCalled();
      expect(accesibilidad.anunciar).toHaveBeenCalledWith(
        'Se copió el evento al portapapeles.',
        false,
      );
    });
  });

  describe('acciones secundarias', () => {
    it('la hoja de acciones incluye cancelar en un evento vigente', async () => {
      await componente.abrirAcciones(crearEvento({ estado: 'programado' }));

      const botones = controlador.create.mock.calls[0][0].buttons as { text: string }[];
      expect(botones.map((boton) => boton.text)).toEqual(
        expect.arrayContaining(['Editar', 'Compartir', 'Cancelar el evento', 'Eliminar']),
      );
    });

    it('un evento ya cancelado no ofrece volver a cancelarlo', async () => {
      await componente.abrirAcciones(crearEvento({ estado: 'cancelado' }));

      const botones = controlador.create.mock.calls[0][0].buttons as { text: string }[];
      expect(botones.map((boton) => boton.text)).not.toContain('Cancelar el evento');
    });

    it('ofrece ver los parecidos sólo si los hay', async () => {
      lugares.recomendarSimilares.mockReturnValue([
        { evento: crearEvento({ titulo: 'Parecido' }), afinidad: 50, motivo: 'comparte taller' },
      ] as never);

      await componente.abrirAcciones(crearEvento());

      const botones = controlador.create.mock.calls[0][0].buttons as { text: string }[];
      expect(botones.some((boton) => boton.text.includes('parecido'))).toBe(true);
    });

    it('avisa cuando no hay eventos parecidos', async () => {
      lugares.recomendarSimilares.mockReturnValue([]);

      await componente.mostrarSimilares(crearEvento());

      expect(accesibilidad.anunciar).toHaveBeenCalledWith(
        expect.stringContaining('No encontramos'),
        false,
      );
    });

    it('la confirmación de eliminar advierte que no se puede deshacer', async () => {
      await componente.confirmarEliminacion(crearEvento({ titulo: 'Taller' }));

      const alerta = controlador.create.mock.calls[0][0] as { message: string };
      expect(alerta.message).toContain('no se puede deshacer');
      expect(alerta.message).toContain('Taller');
    });

    it('la confirmación de cancelar aclara que el evento no se elimina', async () => {
      await componente.confirmarCancelacion(crearEvento());

      const alerta = controlador.create.mock.calls[0][0] as { message: string };
      expect(alerta.message).toContain('no se elimina');
    });

    it('el campo de motivo lleva etiqueta accesible', async () => {
      await componente.confirmarCancelacion(crearEvento());

      const alerta = controlador.create.mock.calls[0][0] as {
        inputs: { attributes: Record<string, string> }[];
      };
      expect(alerta.inputs[0].attributes['aria-label']).toBeTruthy();
    });

    it('las opciones de recordatorio llegan marcadas según el evento', async () => {
      await componente.elegirRecordatorios(
        crearEvento({ recordatorios: [crearRecordatorio({ minutosAntes: 60 })] }),
      );

      const alerta = controlador.create.mock.calls[0][0] as {
        inputs: { value: number; checked: boolean }[];
      };
      expect(alerta.inputs.find((item) => item.value === 60)?.checked).toBe(true);
      expect(alerta.inputs.find((item) => item.value === 10)?.checked).toBe(false);
    });
  });

  describe('presentación accesible', () => {
    it('cada distintivo de estado lleva texto, no sólo color', () => {
      const estados = ['programado', 'en-curso', 'finalizado', 'cancelado'] as const;

      for (const estado of estados) {
        const insignia = componente.insigniaEstado(crearEvento({ estado }));
        expect(insignia.texto.length).toBeGreaterThan(0);
        expect(insignia.icono.length).toBeGreaterThan(0);
      }
    });

    it('cada distintivo de sincronización lleva texto e icono', () => {
      const estados = ['local', 'pendiente', 'sincronizado', 'importado'] as const;

      for (const estadoSync of estados) {
        const insignia = componente.insigniaSync(crearEvento({ estadoSync }));
        expect(insignia.texto.length).toBeGreaterThan(0);
        expect(insignia.icono.length).toBeGreaterThan(0);
      }
    });

    it('dice "hoy" cuando el evento es hoy', () => {
      const dentroDeUnaHora = new Date(Date.now() + 3_600_000).toISOString();

      expect(componente.cuando(crearEvento({ inicio: dentroDeUnaHora }))).toContain('Hoy');
    });

    it('dice "mañana" cuando el evento es mañana', () => {
      const manana = new Date(Date.now() + 86_400_000).toISOString();

      expect(componente.cuando(crearEvento({ inicio: manana }))).toContain('Mañana');
    });

    it('un evento de todo el día no muestra hora', () => {
      expect(componente.cuando(crearEvento({ todoElDia: true }))).toContain('todo el día');
    });

    it('expresa cuánto falta en minutos, horas o días', () => {
      expect(
        componente.cuantoFalta(crearEvento({ inicio: new Date(Date.now() + 1_800_000).toISOString() })),
      ).toContain('min');
      expect(
        componente.cuantoFalta(
          crearEvento({ inicio: new Date(Date.now() + 5 * 3_600_000).toISOString() }),
        ),
      ).toContain('h');
      expect(
        componente.cuantoFalta(
          crearEvento({ inicio: new Date(Date.now() + 3 * 86_400_000).toISOString() }),
        ),
      ).toContain('días');
    });

    it('un evento pasado no dice cuánto falta', () => {
      expect(componente.cuantoFalta(crearEvento({ inicio: '2020-01-01T10:00:00.000Z' }))).toBe('');
    });

    it('describe las anticipaciones en palabras', () => {
      expect(componente.textoAnticipacion(0)).toBe('Al comenzar');
      expect(componente.textoAnticipacion(30)).toContain('minutos');
      expect(componente.textoAnticipacion(60)).toBe('1 hora antes');
      expect(componente.textoAnticipacion(1440)).toBe('1 día antes');
      expect(componente.textoAnticipacion(10080)).toBe('7 días antes');
    });

    it('el resumen accesible reúne todo lo que la tarjeta muestra con iconos', () => {
      // Es lo que un lector de pantalla lee de la tarjeta: si aquí falta algo,
      // ese dato simplemente no existe para quien no ve la pantalla.
      const resumen = componente.resumenAccesible(
        crearEvento({
          titulo: 'Defensa de título',
          lugar: crearLugar({ nombre: 'Sala 204' }),
          recordatorios: [crearRecordatorio()],
        }),
      );

      expect(resumen).toContain('Defensa de título');
      expect(resumen).toContain('Sala 204');
      expect(resumen).toContain('recordatorio');
    });

    it('arma un enlace al mapa cuando hay coordenadas', () => {
      const enlace = componente.enlaceMapa(
        crearEvento({
          lugar: crearLugar({
            coordenadas: crearUbicacion({ latitud: -33.447487, longitud: -70.673676 }),
          }),
        }),
      );

      expect(enlace).toContain('https://www.openstreetmap.org/');
      expect(enlace).toContain('-33.447487');
    });

    it('sin coordenadas no hay enlace al mapa', () => {
      expect(componente.enlaceMapa(crearEvento({ lugar: crearLugar({ coordenadas: null }) }))).toBeNull();
    });
  });

  it('se da de baja de las suscripciones al cerrarse', () => {
    componente.ngOnDestroy();

    eventos$.next([crearEvento()]);

    expect(componente.eventos).toHaveLength(0);
  });
});
