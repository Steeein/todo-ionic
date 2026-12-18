import { ComponentFixture, TestBed } from '@angular/core/testing';
import { RouterModule } from '@angular/router';
import { AlertController, LoadingController, ToastController } from '@ionic/angular/lazy';
import { BehaviorSubject } from 'rxjs';
import { vi } from 'vitest';

import { AccesibilidadService } from '../core/accesibilidad.service';
import { CredencialCalendario, EstadoProveedor } from '../models/calendario.model';
import { CalendarioService } from '../services/calendario.service';
import { EventoService } from '../services/evento.service';
import { CalendarioPage } from './calendario.page';
import { CalendarioPageModule } from './calendario.module';

/**
 * Pruebas de la pantalla de calendarios externos.
 *
 * Lo que de verdad hay que comprobar aquí, más allá de que los botones llamen
 * a los servicios, es el **trato del token**: el campo donde se pega tiene que
 * ser de contraseña, llevar etiqueta accesible, y un token vacío no puede
 * llegar al servicio. También que el mensaje de desconectar diga la verdad:
 * que los eventos ya importados se conservan.
 */
describe('CalendarioPage', () => {
  let componente: CalendarioPage;
  let fixture: ComponentFixture<CalendarioPage>;

  const credenciales$ = new BehaviorSubject<CredencialCalendario[]>([]);

  const estadoInicial: EstadoProveedor[] = [
    { proveedor: 'google', nombre: 'Google Calendar', conectado: false, cuenta: null, ultimaSincronizacion: null },
    { proveedor: 'outlook', nombre: 'Outlook Calendar', conectado: false, cuenta: null, ultimaSincronizacion: null },
    { proveedor: 'ics', nombre: 'Archivo .ics', conectado: true, cuenta: null, ultimaSincronizacion: null },
  ];

  const calendario = {
    credenciales$,
    estadoProveedores: vi.fn(() => estadoInicial),
    conectar: vi.fn().mockResolvedValue(true),
    desconectar: vi.fn().mockResolvedValue(undefined),
  };

  const eventos = {
    inicializar: vi.fn().mockResolvedValue(undefined),
    pendientes: vi.fn(() => []),
    importarDeCalendario: vi.fn(),
    exportarACalendario: vi.fn(),
    exportarIcs: vi.fn(() => 'BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n'),
    nombreProveedor: vi.fn((proveedor: string) =>
      proveedor === 'google' ? 'Google Calendar' : proveedor === 'outlook' ? 'Outlook Calendar' : 'Archivo .ics',
    ),
  };

  const accesibilidad = { anunciar: vi.fn() };

  const presentar = vi.fn().mockResolvedValue(undefined);
  const descartar = vi.fn().mockResolvedValue(undefined);
  const alertCtrl = { create: vi.fn() };
  const toastCtrl = { create: vi.fn() };
  const loadingCtrl = { create: vi.fn() };

  /** Dispara el botón de una alerta por su texto, con los datos indicados. */
  async function pulsar(texto: string, datos?: unknown): Promise<void> {
    const alerta = alertCtrl.create.mock.calls.at(-1)?.[0] as {
      buttons: { text: string; handler?: (datos?: unknown) => void }[];
    };
    const boton = alerta.buttons.find((item) => item.text === texto);
    if (!boton?.handler) {
      throw new Error(`La alerta no tiene un botón "${texto}" con acción`);
    }
    boton.handler(datos);
    // El manejador lanza una promesa sin esperarla: se cede el turno.
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  }

  beforeEach(async () => {
    vi.clearAllMocks();
    credenciales$.next([]);
    calendario.estadoProveedores.mockReturnValue(estadoInicial);
    calendario.conectar.mockResolvedValue(true);
    eventos.pendientes.mockReturnValue([]);
    eventos.importarDeCalendario.mockResolvedValue({
      ok: true,
      codigo: 'ok',
      mensaje: 'Se importaron 2 evento(s).',
      proveedor: 'google',
      importados: 2,
      omitidos: 0,
      descartados: 0,
    });
    eventos.exportarACalendario.mockResolvedValue({
      ok: true,
      codigo: 'ok',
      mensaje: 'Se enviaron 1 evento(s).',
      proveedor: 'google',
      enviados: 1,
      fallidos: 0,
    });
    alertCtrl.create.mockResolvedValue({ present: presentar });
    toastCtrl.create.mockResolvedValue({ present: presentar });
    loadingCtrl.create.mockResolvedValue({ present: presentar, dismiss: descartar });

    await TestBed.configureTestingModule({
      imports: [CalendarioPageModule, RouterModule.forRoot([])],
      providers: [
        { provide: CalendarioService, useValue: calendario },
        { provide: EventoService, useValue: eventos },
        { provide: AccesibilidadService, useValue: accesibilidad },
        { provide: AlertController, useValue: alertCtrl },
        { provide: ToastController, useValue: toastCtrl },
        { provide: LoadingController, useValue: loadingCtrl },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(CalendarioPage);
    componente = fixture.componentInstance;
    fixture.detectChanges();
  });

  afterEach(() => {
    // Los sujetos de los dobles son del archivo, no del componente: sin
    // destruir cada montaje, las suscripciones de una prueba siguen vivas en
    // la siguiente y reaccionan a sus emisiones.
    fixture.destroy();
  });

  it('se crea', () => {
    expect(componente).toBeTruthy();
  });

  describe('estado de los proveedores', () => {
    it('muestra los tres proveedores al abrir', async () => {
      await componente.ngOnInit();

      expect(componente.proveedores).toHaveLength(3);
    });

    it('cada proveedor tiene icono, color y una explicación', () => {
      for (const proveedor of ['google', 'outlook', 'ics'] as const) {
        const datos = componente.datosDe(proveedor);
        expect(datos.icono).toBeTruthy();
        expect(datos.color).toBeTruthy();
        expect(datos.explicacion.length).toBeGreaterThan(20);
      }
    });

    it('cuenta los eventos pendientes de subir', () => {
      eventos.pendientes.mockReturnValue([{}, {}] as never);

      expect(componente.pendientes).toBe(2);
    });

    it('dice "nunca" cuando no hubo sincronización', () => {
      expect(componente.fechaLegible(null)).toBe('nunca');
    });

    it('muestra la fecha de la última sincronización', () => {
      expect(componente.fechaLegible('2026-03-15T19:00:00.000Z')).toMatch(/\d{2}/);
    });
  });

  describe('conectar una cuenta', () => {
    it('el token se pide en un campo de contraseña y con etiqueta', async () => {
      await componente.conectar('google');

      const alerta = alertCtrl.create.mock.calls[0][0] as {
        inputs: { name: string; type: string; attributes: Record<string, string> }[];
      };
      const token = alerta.inputs.find((campo) => campo.name === 'token')!;

      expect(token.type).toBe('password');
      expect(token.attributes['aria-label']).toBe('Token de acceso');
    });

    it('explica qué permiso hace falta en cada proveedor', async () => {
      await componente.conectar('google');
      expect((alertCtrl.create.mock.calls[0][0] as { message: string }).message).toContain(
        'calendar.events',
      );

      await componente.conectar('outlook');
      expect((alertCtrl.create.mock.calls[1][0] as { message: string }).message).toContain(
        'Calendars.ReadWrite',
      );
    });

    it('el archivo .ics no pide credenciales', async () => {
      await componente.conectar('ics');

      expect(alertCtrl.create).not.toHaveBeenCalled();
    });

    it('un token vacío no llega al servicio', async () => {
      await componente.conectar('google');

      await pulsar('Conectar', { cuenta: 'diego@ipss.cl', token: '   ' });

      expect(calendario.conectar).not.toHaveBeenCalled();
      expect(accesibilidad.anunciar).toHaveBeenCalledWith(
        expect.stringContaining('token'),
        false,
      );
    });

    it('guarda la credencial con una hora de vigencia', async () => {
      await componente.conectar('google');

      await pulsar('Conectar', { cuenta: 'diego@ipss.cl', token: 'ya29.token' });

      const credencial = calendario.conectar.mock.calls[0][0] as CredencialCalendario;
      expect(credencial).toMatchObject({
        proveedor: 'google',
        token: 'ya29.token',
        calendario: 'primary',
        cuenta: 'diego@ipss.cl',
      });
      // Los tokens de acceso de ambos proveedores duran una hora: anotarlo
      // permite avisar antes de que la petición falle con un 401.
      expect(Date.parse(credencial.expiraEn!)).toBeGreaterThan(Date.now());
    });

    it('usa el calendario por omisión de cada proveedor', async () => {
      await componente.conectar('outlook');

      await pulsar('Conectar', { token: 'tok' });

      expect((calendario.conectar.mock.calls[0][0] as CredencialCalendario).calendario).toBe(
        'calendar',
      );
    });

    it('informa si la credencial no se pudo guardar', async () => {
      calendario.conectar.mockResolvedValue(false);
      await componente.conectar('google');

      await pulsar('Conectar', { token: 'ya29.token' });

      expect(accesibilidad.anunciar).toHaveBeenCalledWith(
        'No se pudo guardar la credencial.',
        true,
      );
    });

    it('desconectar advierte que los eventos importados se conservan', async () => {
      await componente.desconectar('google');

      expect((alertCtrl.create.mock.calls[0][0] as { message: string }).message).toContain(
        'se conservan',
      );
    });

    it('desconectar borra el token del dispositivo', async () => {
      await componente.desconectar('google');

      await pulsar('Desconectar');

      expect(calendario.desconectar).toHaveBeenCalledWith('google');
    });
  });

  describe('importar', () => {
    it('importa de Google y muestra el resultado', async () => {
      await componente.importar('google');

      expect(eventos.importarDeCalendario).toHaveBeenCalledWith('google');
      expect(componente.ultimoMensaje).toContain('Se importaron');
      expect(componente.trabajando).toBe(false);
    });

    it('muestra el indicador de carga mientras lee', async () => {
      await componente.importar('outlook');

      expect(loadingCtrl.create).toHaveBeenCalled();
      expect(descartar).toHaveBeenCalled();
    });

    it('deja de trabajar aunque la importación falle', async () => {
      eventos.importarDeCalendario.mockRejectedValue(new Error('fallo'));

      await expect(componente.importar('google')).rejects.toThrow();

      // El `finally` es lo que evita que la pantalla quede bloqueada.
      expect(componente.trabajando).toBe(false);
      expect(descartar).toHaveBeenCalled();
    });

    it('para un .ics pide pegar el contenido', async () => {
      await componente.importar('ics');

      const alerta = alertCtrl.create.mock.calls[0][0] as {
        header: string;
        inputs: { type: string; attributes: Record<string, unknown> }[];
      };
      expect(alerta.header).toContain('.ics');
      expect(alerta.inputs[0].type).toBe('textarea');
      expect(alerta.inputs[0].attributes['aria-label']).toBeTruthy();
    });

    it('no importa un .ics vacío', async () => {
      await componente.pedirArchivoIcs();

      await pulsar('Importar', { contenido: '   ' });

      expect(eventos.importarDeCalendario).not.toHaveBeenCalled();
      expect(accesibilidad.anunciar).toHaveBeenCalledWith(
        'No pegaste ningún contenido.',
        false,
      );
    });

    it('importa el contenido pegado', async () => {
      await componente.pedirArchivoIcs();

      await pulsar('Importar', { contenido: 'BEGIN:VCALENDAR' });

      expect(eventos.importarDeCalendario).toHaveBeenCalledWith('ics', 'BEGIN:VCALENDAR');
    });
  });

  describe('exportar', () => {
    it('envía los pendientes al proveedor', async () => {
      await componente.exportar('google');

      expect(eventos.exportarACalendario).toHaveBeenCalledWith('google');
      expect(componente.ultimoMensaje).toContain('Se enviaron');
    });

    it('avisa en amarillo cuando la exportación no salió del todo bien', async () => {
      eventos.exportarACalendario.mockResolvedValue({
        ok: false,
        codigo: 'sin-conexion',
        mensaje: 'Sin conexión.',
        proveedor: 'google',
        enviados: 0,
        fallidos: 0,
      });

      await componente.exportar('google');

      expect(toastCtrl.create).toHaveBeenCalledWith(
        expect.objectContaining({ color: 'warning' }),
      );
    });

    it('para un .ics genera el archivo en el dispositivo', () => {
      // Se arma con un Blob y un enlace temporal: la agenda del usuario no
      // pasa por ningún servidor para poder exportarse.
      const crearUrl = vi.fn(() => 'blob:prueba');
      const revocar = vi.fn();
      const originalCrear = URL.createObjectURL;
      const originalRevocar = URL.revokeObjectURL;
      URL.createObjectURL = crearUrl as unknown as typeof URL.createObjectURL;
      URL.revokeObjectURL = revocar as unknown as typeof URL.revokeObjectURL;

      componente.descargarIcs();

      expect(eventos.exportarIcs).toHaveBeenCalled();
      expect(crearUrl).toHaveBeenCalled();
      expect(revocar).toHaveBeenCalled();

      URL.createObjectURL = originalCrear;
      URL.revokeObjectURL = originalRevocar;
    });

    it('informa si el archivo no se pudo generar', () => {
      const originalCrear = URL.createObjectURL;
      URL.createObjectURL = (() => {
        throw new Error('sin soporte');
      }) as unknown as typeof URL.createObjectURL;

      componente.descargarIcs();

      expect(toastCtrl.create).toHaveBeenCalledWith(
        expect.objectContaining({ color: 'danger' }),
      );

      URL.createObjectURL = originalCrear;
    });
  });

  it('se da de baja de la suscripción al cerrarse', async () => {
    // `detectChanges` del montaje ya ejecutó `ngOnInit`, que es asíncrono: se
    // deja terminar su cola de microtareas antes de contar, porque si no lo
    // que se mediría sería su propia cola y no la suscripción.
    await componente.ngOnInit();
    await Promise.resolve();
    calendario.estadoProveedores.mockClear();

    componente.ngOnDestroy();
    credenciales$.next([]);

    expect(calendario.estadoProveedores).not.toHaveBeenCalled();
  });
});
