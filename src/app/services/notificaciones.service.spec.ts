import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { NotificacionesService } from './notificaciones.service';
import {
  PREFERENCIAS_NOTIFICACION_INICIALES,
  PreferenciasNotificacion,
} from '../models/notificacion.model';
import { crearEvento, crearRecordatorio } from '../testing/fabricas';
import { dobles, reiniciarPlugins } from '../testing/plugins';
import { silenciarConsola } from '../testing/consola';

vi.mock('@capacitor/push-notifications', () => import('../testing/plugins').then((m) => m.push()));
vi.mock('@capacitor/local-notifications', () => import('../testing/plugins').then((m) => m.locales()));
vi.mock('@capacitor/preferences', () => import('../testing/plugins').then((m) => m.preferencias()));
vi.mock('@capacitor/core', () => import('../testing/plugins').then((m) => m.nucleo()));

/**
 * Pruebas automatizadas del envío y la recepción de notificaciones.
 *
 * Es uno de los puntos que el enunciado pide explícitamente probar de forma
 * automatizada, y la dificultad está clara: ni FCM ni el planificador de
 * Android existen en una suite de pruebas. Lo que sí se puede comprobar, y es
 * lo que de verdad falla en la práctica, es el comportamiento de la aplicación
 * **alrededor** de los plugins:
 *
 *  - que pida el permiso en el orden correcto y no insista cuando ya lo
 *    denegaron;
 *  - que cancele lo anterior antes de reprogramar, para no dejar vivo el aviso
 *    de una hora que ya cambió;
 *  - que descarte los recordatorios que caen en el pasado o en la franja de
 *    silencio;
 *  - que los identificadores numéricos sean estables, que es lo que hace que
 *    reprogramar reemplace en vez de duplicar;
 *  - que un aviso recibido llegue a la bandeja y se pueda marcar como leído.
 */
describe('NotificacionesService (push y recordatorios)', () => {
  let restaurarConsola: () => void;
  let servicio: NotificacionesService;

  function preferencias(parcial: Partial<PreferenciasNotificacion> = {}): PreferenciasNotificacion {
    return {
      ...PREFERENCIAS_NOTIFICACION_INICIALES,
      // Se anula la franja de silencio por omisión: si no, la mitad de las
      // pruebas dependería de la hora a la que se ejecuta la suite.
      silencioDesde: '00:00',
      silencioHasta: '00:00',
      ...parcial,
    };
  }

  /** Lee las notificaciones que se mandaron al plugin en la última llamada. */
  function programadas(): { id: number; title: string; body: string; schedule?: { at: Date } }[] {
    const ultima = dobles.localProgramar.mock.calls.at(-1);
    return (ultima?.[0] as { notifications: never[] } | undefined)?.notifications ?? [];
  }

  beforeEach(() => {
    restaurarConsola = silenciarConsola();
    reiniciarPlugins();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({});
    servicio = TestBed.inject(NotificacionesService);
  });

  afterEach(() => {
    restaurarConsola();
  });

  describe('disponibilidad', () => {
    it('declara push y locales disponibles en un dispositivo', () => {
      expect(servicio.pushDisponible()).toBe(true);
      expect(servicio.localesDisponibles()).toBe(true);
    });

    it('declara push no disponible en el navegador', () => {
      dobles.esPlataformaNativa.mockReturnValue(false);
      expect(servicio.pushDisponible()).toBe(false);
    });

    it('declara no disponible si el plugin no está instalado', () => {
      dobles.pluginDisponible.mockReturnValue(false);
      expect(servicio.localesDisponibles()).toBe(false);
    });

    it('el estado inicial no afirma nada que no sepa', () => {
      expect(servicio.estadoPush()).toMatchObject({
        disponible: false,
        registrado: false,
        permiso: 'no-solicitado',
        token: null,
      });
    });
  });

  describe('registro en el servicio push', () => {
    it('pide el permiso y registra cuando está en prompt', async () => {
      dobles.pushVerificarPermisos.mockResolvedValue({ receive: 'prompt' });
      dobles.pushPedirPermisos.mockResolvedValue({ receive: 'granted' });

      const estado = await servicio.registrarPush();

      expect(dobles.pushPedirPermisos).toHaveBeenCalled();
      expect(dobles.pushRegistrar).toHaveBeenCalled();
      expect(estado).toMatchObject({ registrado: true, permiso: 'concedido' });
    });

    it('no vuelve a pedir el permiso si ya está concedido', async () => {
      dobles.pushVerificarPermisos.mockResolvedValue({ receive: 'granted' });

      await servicio.registrarPush();

      expect(dobles.pushPedirPermisos).not.toHaveBeenCalled();
      expect(dobles.pushRegistrar).toHaveBeenCalled();
    });

    it('no insiste cuando el usuario ya lo denegó', async () => {
      // Volver a pedirlo no muestra ningún diálogo y deja al usuario sin
      // explicación de por qué no pasa nada.
      dobles.pushVerificarPermisos.mockResolvedValue({ receive: 'denied' });

      const estado = await servicio.registrarPush();

      expect(dobles.pushPedirPermisos).not.toHaveBeenCalled();
      expect(dobles.pushRegistrar).not.toHaveBeenCalled();
      expect(estado.permiso).toBe('denegado');
    });

    it('instala las escuchas antes de registrar', async () => {
      // `register()` no devuelve el token: lo entrega después por el evento
      // `registration`, así que registrar sin escuchas pierde el token.
      await servicio.registrarPush();

      const ordenEscucha = dobles.pushEscuchar.mock.invocationCallOrder[0];
      const ordenRegistro = dobles.pushRegistrar.mock.invocationCallOrder[0];
      expect(ordenEscucha).toBeLessThan(ordenRegistro);
    });

    it('escucha los cuatro eventos del plugin', async () => {
      await servicio.instalarEscuchas();

      const eventos = dobles.pushEscuchar.mock.calls.map((llamada) => llamada[0]);
      expect(eventos).toEqual(
        expect.arrayContaining([
          'registration',
          'registrationError',
          'pushNotificationReceived',
          'pushNotificationActionPerformed',
        ]),
      );
    });

    it('instalar las escuchas dos veces no las duplica', async () => {
      await servicio.instalarEscuchas();
      const primeras = dobles.pushEscuchar.mock.calls.length;
      await servicio.instalarEscuchas();

      expect(dobles.pushEscuchar.mock.calls.length).toBe(primeras);
    });

    it('guarda el token que entrega FCM', async () => {
      await servicio.instalarEscuchas();
      const escucha = dobles.pushEscuchar.mock.calls.find(
        (llamada) => llamada[0] === 'registration',
      )?.[1] as (token: { value: string }) => void;

      escucha({ value: 'token-larguisimo-de-fcm-1234' });

      expect(servicio.estadoPush()).toMatchObject({
        token: 'token-larguisimo-de-fcm-1234',
        registrado: true,
      });
    });

    it('un aviso push recibido llega a la bandeja', async () => {
      await servicio.instalarEscuchas();
      const escucha = dobles.pushEscuchar.mock.calls.find(
        (llamada) => llamada[0] === 'pushNotificationReceived',
      )?.[1] as (notificacion: unknown) => void;

      escucha({
        title: 'Evento cancelado',
        body: 'El taller de hoy no se hará',
        data: { eventoId: 'evento-9' },
      });

      const [aviso] = servicio.avisos();
      expect(aviso).toMatchObject({
        canal: 'push',
        titulo: 'Evento cancelado',
        eventoId: 'evento-9',
      });
    });

    it('anota el error cuando FCM rechaza el registro', async () => {
      await servicio.instalarEscuchas();
      const escucha = dobles.pushEscuchar.mock.calls.find(
        (llamada) => llamada[0] === 'registrationError',
      )?.[1] as (error: { error: string }) => void;

      escucha({ error: 'SERVICE_NOT_AVAILABLE' });

      expect(servicio.estadoPush()).toMatchObject({
        registrado: false,
        ultimoError: 'SERVICE_NOT_AVAILABLE',
      });
    });

    it('en el navegador informa que no está disponible, sin romper', async () => {
      dobles.esPlataformaNativa.mockReturnValue(false);

      const estado = await servicio.registrarPush();

      expect(estado).toMatchObject({ disponible: false, permiso: 'no-disponible' });
      expect(estado.ultimoError).toBeTruthy();
    });

    it('un fallo del plugin queda registrado y no propaga la excepción', async () => {
      dobles.pushRegistrar.mockRejectedValue(new Error('sin google-services.json'));

      const estado = await servicio.registrarPush();

      expect(estado.registrado).toBe(false);
      expect(estado.ultimoError).toContain('google-services');
    });
  });

  describe('permisos de las notificaciones locales', () => {
    it('concede y crea el canal de Android', async () => {
      expect(await servicio.prepararLocales()).toBe('concedido');
      expect(dobles.localCrearCanal).toHaveBeenCalledWith(
        expect.objectContaining({ id: NotificacionesService.CANAL_ID }),
      );
    });

    it('devuelve denegado cuando el usuario no autoriza', async () => {
      dobles.localVerificarPermisos.mockResolvedValue({ display: 'denied' });

      expect(await servicio.prepararLocales()).toBe('denegado');
      expect(dobles.localCrearCanal).not.toHaveBeenCalled();
    });

    it('sigue adelante aunque createChannel falle (iOS no lo tiene)', async () => {
      dobles.localCrearCanal.mockRejectedValue(new Error('not implemented'));

      expect(await servicio.prepararLocales()).toBe('concedido');
    });

    it('informa no-disponible si el plugin revienta', async () => {
      dobles.localVerificarPermisos.mockRejectedValue(new Error('plugin roto'));

      expect(await servicio.prepararLocales()).toBe('no-disponible');
    });
  });

  describe('programar recordatorios por proximidad', () => {
    it('programa las anticipaciones por omisión', async () => {
      const evento = crearEvento();

      const resultado = await servicio.programarRecordatorios(evento, preferencias());

      expect(resultado.ok).toBe(true);
      expect(resultado.recordatorios).toHaveLength(2);
      expect(resultado.recordatorios.map((item) => item.minutosAntes)).toEqual([60, 10]);
    });

    it('cancela lo anterior antes de volver a programar', async () => {
      const evento = crearEvento({ recordatorios: [crearRecordatorio({ idNotificacion: 777 })] });

      await servicio.programarRecordatorios(evento, preferencias(), [30]);

      expect(dobles.localCancelar).toHaveBeenCalledWith({ notifications: [{ id: 777 }] });
      expect(
        dobles.localCancelar.mock.invocationCallOrder[0],
      ).toBeLessThan(dobles.localProgramar.mock.invocationCallOrder[0]);
    });

    it('descarta un recordatorio que caería en el pasado', async () => {
      // El evento empieza en dos horas: un aviso con tres horas de
      // anticipación se dispararía de inmediato, que es peor que no avisar.
      const resultado = await servicio.programarRecordatorios(crearEvento(), preferencias(), [180, 30]);

      expect(resultado.recordatorios.map((item) => item.minutosAntes)).toEqual([30]);
      expect(resultado.omitidos).toBe(1);
    });

    it('un evento ya pasado no genera ningún recordatorio', async () => {
      const pasado = crearEvento({ inicio: '2020-01-01T10:00:00.000Z' });

      const resultado = await servicio.programarRecordatorios(pasado, preferencias());

      expect(resultado.recordatorios).toHaveLength(0);
      expect(resultado.mensaje).toContain('demasiado cerca');
      expect(dobles.localProgramar).not.toHaveBeenCalled();
    });

    it('un evento cancelado no genera recordatorios', async () => {
      const resultado = await servicio.programarRecordatorios(
        crearEvento({ estado: 'cancelado' }),
        preferencias(),
      );

      expect(resultado.recordatorios).toHaveLength(0);
      expect(dobles.localProgramar).not.toHaveBeenCalled();
    });

    it('respeta el interruptor general de las preferencias', async () => {
      const resultado = await servicio.programarRecordatorios(
        crearEvento(),
        preferencias({ activas: false }),
      );

      expect(resultado.recordatorios).toHaveLength(0);
      expect(resultado.mensaje).toContain('desactivados');
    });

    it('respeta el interruptor de los recordatorios', async () => {
      const resultado = await servicio.programarRecordatorios(
        crearEvento(),
        preferencias({ recordatorios: false }),
      );

      expect(resultado.recordatorios).toHaveLength(0);
    });

    it('no programa nada dentro de la franja de silencio', async () => {
      // La franja cubre el día entero, así que cualquier instante cae dentro.
      const resultado = await servicio.programarRecordatorios(
        crearEvento(),
        preferencias({ silencioDesde: '00:00', silencioHasta: '23:59' }),
        [30],
      );

      expect(resultado.recordatorios).toHaveLength(0);
      expect(resultado.omitidos).toBe(1);
    });

    it('quita anticipaciones duplicadas y las ordena de mayor a menor', async () => {
      const resultado = await servicio.programarRecordatorios(
        crearEvento(),
        preferencias(),
        [10, 30, 10, 60],
      );

      expect(resultado.recordatorios.map((item) => item.minutosAntes)).toEqual([60, 30, 10]);
    });

    it('descarta anticipaciones absurdas', async () => {
      const resultado = await servicio.programarRecordatorios(
        crearEvento(),
        preferencias(),
        [-5, 30, 99_999, Number.NaN],
      );

      expect(resultado.recordatorios.map((item) => item.minutosAntes)).toEqual([30]);
    });

    it('manda al sistema el canal, la hora y el evento al que pertenece', async () => {
      const evento = crearEvento({ id: 'evento-42', titulo: 'Defensa de título' });

      await servicio.programarRecordatorios(evento, preferencias(), [30]);
      const [notificacion] = programadas();

      expect(notificacion.title).toContain('30 minutos');
      expect(notificacion.body).toContain('Defensa de título');
      expect(notificacion).toMatchObject({
        channelId: NotificacionesService.CANAL_ID,
        extra: { eventoId: 'evento-42', minutosAntes: '30' },
      });
    });

    it('redacta el título en horas cuando la anticipación es larga', async () => {
      const lejano = crearEvento({ inicio: new Date(Date.now() + 5 * 3_600_000).toISOString() });

      await servicio.programarRecordatorios(lejano, preferencias(), [120]);

      expect(programadas()[0].title).toContain('2 horas');
    });

    it('informa el fallo si el sistema rechaza la programación', async () => {
      dobles.localProgramar.mockRejectedValue(new Error('too many alarms'));

      const resultado = await servicio.programarRecordatorios(crearEvento(), preferencias(), [30]);

      expect(resultado.ok).toBe(false);
      expect(resultado.recordatorios).toHaveLength(0);
    });

    it('en el navegador los recordatorios quedan en la ficha sin reventar', async () => {
      dobles.esPlataformaNativa.mockReturnValue(false);

      const resultado = await servicio.programarRecordatorios(crearEvento(), preferencias(), [30]);

      expect(resultado.ok).toBe(true);
      expect(resultado.recordatorios).toHaveLength(1);
      expect(dobles.localProgramar).not.toHaveBeenCalled();
    });

    it('lee del sistema los recordatorios pendientes', async () => {
      dobles.localPendientes.mockResolvedValue({ notifications: [{ id: 1 }, { id: 2 }] });

      expect(await servicio.pendientesEnSistema()).toEqual([1, 2]);
    });

    it('devuelve una lista vacía si no se pueden leer los pendientes', async () => {
      dobles.localPendientes.mockRejectedValue(new Error('no disponible'));

      expect(await servicio.pendientesEnSistema()).toEqual([]);
    });
  });

  describe('identificadores numéricos', () => {
    it('el mismo texto da siempre el mismo número', () => {
      // Es lo que hace que reprogramar un recordatorio reemplace al anterior
      // en vez de acumular duplicados en la bandeja del sistema.
      expect(servicio.idNumerico('evento-1:60')).toBe(servicio.idNumerico('evento-1:60'));
    });

    it('textos distintos dan números distintos', () => {
      expect(servicio.idNumerico('evento-1:60')).not.toBe(servicio.idNumerico('evento-1:10'));
    });

    it('siempre es un entero positivo de 31 bits', () => {
      const muestras = ['', 'a', 'evento-1:0', crypto.randomUUID(), 'ñ'.repeat(200)];

      for (const texto of muestras) {
        const id = servicio.idNumerico(texto);
        expect(Number.isInteger(id)).toBe(true);
        expect(id).toBeGreaterThanOrEqual(0);
        expect(id).toBeLessThan(2147483647);
      }
    });
  });

  describe('horario de silencio', () => {
    const conFranja = (desde: string, hasta: string) =>
      preferencias({ silencioDesde: desde, silencioHasta: hasta });

    function aLasHoras(hora: number, minuto = 0): Date {
      const fecha = new Date();
      fecha.setHours(hora, minuto, 0, 0);
      return fecha;
    }

    it('reconoce una franja que cruza la medianoche', () => {
      const franja = conFranja('23:00', '07:00');

      expect(servicio.enHorarioDeSilencio(aLasHoras(23, 30), franja)).toBe(true);
      expect(servicio.enHorarioDeSilencio(aLasHoras(3), franja)).toBe(true);
      expect(servicio.enHorarioDeSilencio(aLasHoras(6, 59), franja)).toBe(true);
      expect(servicio.enHorarioDeSilencio(aLasHoras(7), franja)).toBe(false);
      expect(servicio.enHorarioDeSilencio(aLasHoras(15), franja)).toBe(false);
    });

    it('reconoce una franja dentro del mismo día', () => {
      const franja = conFranja('13:00', '15:00');

      expect(servicio.enHorarioDeSilencio(aLasHoras(14), franja)).toBe(true);
      expect(servicio.enHorarioDeSilencio(aLasHoras(12, 59), franja)).toBe(false);
      expect(servicio.enHorarioDeSilencio(aLasHoras(15), franja)).toBe(false);
    });

    it('una franja vacía no silencia nada', () => {
      expect(servicio.enHorarioDeSilencio(aLasHoras(3), conFranja('00:00', '00:00'))).toBe(false);
    });

    it('una hora mal escrita no silencia nada', () => {
      expect(servicio.enHorarioDeSilencio(aLasHoras(3), conFranja('25:00', '07:00'))).toBe(false);
      expect(servicio.enHorarioDeSilencio(aLasHoras(3), conFranja('de noche', '07:00'))).toBe(false);
    });
  });

  describe('bandeja de avisos', () => {
    it('recibe un aviso y lo deja sin leer', () => {
      const aviso = servicio.recibir({ canal: 'local', titulo: 'Hola', cuerpo: 'Qué tal' });

      expect(aviso.leido).toBe(false);
      expect(servicio.sinLeer()).toBe(1);
    });

    it('pone el más nuevo primero', () => {
      servicio.recibir({ canal: 'local', titulo: 'Primero', cuerpo: '' });
      servicio.recibir({ canal: 'local', titulo: 'Segundo', cuerpo: '' });

      expect(servicio.avisos()[0].titulo).toBe('Segundo');
    });

    it('marca un aviso como leído', () => {
      const aviso = servicio.recibir({ canal: 'push', titulo: 'Hola', cuerpo: '' });

      servicio.marcarLeido(aviso.id);

      expect(servicio.sinLeer()).toBe(0);
    });

    it('marcar un identificador inexistente no altera nada', () => {
      servicio.recibir({ canal: 'push', titulo: 'Hola', cuerpo: '' });

      servicio.marcarLeido('no-existe');

      expect(servicio.sinLeer()).toBe(1);
    });

    it('conserva como mucho los 50 últimos', () => {
      for (let i = 0; i < 60; i++) {
        servicio.recibir({ canal: 'local', titulo: `Aviso ${i}`, cuerpo: '' });
      }

      expect(servicio.avisos()).toHaveLength(50);
      expect(servicio.avisos()[0].titulo).toBe('Aviso 59');
    });

    it('extrae el identificador del evento de la carga útil', () => {
      const aviso = servicio.recibir({
        canal: 'push',
        titulo: 'Hola',
        cuerpo: '',
        datos: { eventoId: 'evento-3' },
      });

      expect(aviso.eventoId).toBe('evento-3');
    });

    it('limpia la bandeja al cerrar sesión', () => {
      servicio.recibir({ canal: 'push', titulo: 'Hola', cuerpo: '' });

      servicio.limpiarAvisos();

      expect(servicio.avisos()).toEqual([]);
    });

    it('avisarAhora dispara una notificación local y la deja en la bandeja', async () => {
      const aviso = await servicio.avisarAhora('Se canceló el evento', 'El taller de hoy', {
        eventoId: 'evento-5',
      });

      expect(dobles.localProgramar).toHaveBeenCalled();
      expect(aviso).toMatchObject({ canal: 'local', eventoId: 'evento-5' });
    });

    it('avisarAhora cae al canal del navegador si el plugin falla', async () => {
      dobles.localProgramar.mockRejectedValue(new Error('sin permiso'));

      expect((await servicio.avisarAhora('Hola', 'Qué tal')).canal).toBe('navegador');
    });

    it('avisarAhora funciona en el navegador, sin plugin', async () => {
      dobles.esPlataformaNativa.mockReturnValue(false);

      const aviso = await servicio.avisarAhora('Hola', 'Qué tal');

      expect(aviso.canal).toBe('navegador');
      expect(servicio.avisos()).toHaveLength(1);
    });
  });
});
