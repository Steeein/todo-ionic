import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { ApiService, RespuestaApi } from './api.service';
import { CalendarioService } from './calendario.service';
import { AuthService } from '../core/auth.service';
import { CredencialCalendario } from '../models/calendario.model';
import { crearEvento, crearEventoExterno, crearLugar } from '../testing/fabricas';
import { bodega, reiniciarPlugins } from '../testing/plugins';
import { silenciarConsola } from '../testing/consola';

vi.mock('@capacitor/preferences', () => import('../testing/plugins').then((m) => m.preferencias()));
vi.mock('@capacitor/network', () => import('../testing/plugins').then((m) => m.red()));
vi.mock('@capacitor/core', () => import('../testing/plugins').then((m) => m.nucleo()));

const CONTRASENA = 'Cordillera2026';

/**
 * Pruebas de la sincronización con calendarios externos.
 *
 * Es el otro punto que el enunciado manda probar de forma automatizada. La
 * estrategia sigue la división del propio servicio:
 *
 *  - **Los traductores se prueban con objetos literales**, copiados de la
 *    forma en que Google Calendar API v3 y Microsoft Graph v1.0 devuelven los
 *    eventos de verdad. Ahí es donde se esconden los errores caros de la
 *    integración —el evento de todo el día que se corre un día, la hora sin
 *    zona que se desplaza— y ninguno necesita red ni cuentas.
 *  - **El transporte se prueba con un doble de `ApiService`**, comprobando lo
 *    que se manda (cabecera de autorización, ventana de fechas) y lo que se
 *    hace con lo que llega (códigos de error traducidos a algo que el usuario
 *    entienda).
 *  - **El camino `.ics` se prueba de extremo a extremo**, porque no necesita
 *    credenciales y es el que recorre la corrección del trabajo.
 */
describe('CalendarioService (Google, Outlook e .ics)', () => {
  let restaurarConsola: () => void;
  let servicio: CalendarioService;
  let auth: AuthService;

  const api = {
    peticion: vi.fn<(...args: unknown[]) => Promise<RespuestaApi<unknown>>>(),
  };

  function respuesta<T>(datos: T, ok = true, codigo: RespuestaApi<T>['codigo'] = 'ok'): RespuestaApi<T> {
    return {
      ok,
      codigo: ok ? 'ok' : codigo,
      mensaje: ok ? 'ok' : 'fallo',
      datos: ok ? datos : null,
      duracionMs: 11,
    };
  }

  function credencial(parcial: Partial<CredencialCalendario> = {}): CredencialCalendario {
    return {
      proveedor: 'google',
      token: 'ya29.token-de-prueba',
      expiraEn: new Date(Date.now() + 3_600_000).toISOString(),
      calendario: 'primary',
      cuenta: 'diego@ipss.cl',
      ...parcial,
    };
  }

  /** Cabeceras con que se hizo la última petición. */
  function cabecerasEnviadas(): Record<string, string> {
    const opciones = api.peticion.mock.calls.at(-1)?.[3] as
      | { cabeceras?: Record<string, string> }
      | undefined;
    return opciones?.cabeceras ?? {};
  }

  beforeEach(async () => {
    restaurarConsola = silenciarConsola();
    reiniciarPlugins();
    api.peticion.mockReset();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [{ provide: ApiService, useValue: api }],
    });
    servicio = TestBed.inject(CalendarioService);
    auth = TestBed.inject(AuthService);

    await auth.registrar('diego@miseventos.cl', CONTRASENA, 'Diego');
  });

  afterEach(() => {
    restaurarConsola();
  });

  describe('credenciales', () => {
    it('guarda la credencial cifrada, no en claro', async () => {
      await servicio.conectar(credencial({ token: 'ya29.token-secretisimo' }));

      // El token de portador vale tanto como la contraseña de la cuenta: en el
      // dispositivo no puede quedar legible.
      const guardado = [...bodega.values()].join('|');

      expect(guardado).toContain('AES-GCM-256');
      expect(guardado).not.toContain('ya29.token-secretisimo');
    });

    it('guarda bajo una clave propia del usuario', async () => {
      await servicio.conectar(credencial());

      const claves = [...bodega.keys()];
      expect(claves.some((clave) => clave.startsWith(`${CalendarioService.ESPACIO}:`))).toBe(true);
      expect(claves).not.toContain(CalendarioService.ESPACIO);
    });

    it('reemplaza la credencial del mismo proveedor en vez de duplicarla', async () => {
      await servicio.conectar(credencial({ cuenta: 'vieja@ipss.cl' }));
      await servicio.conectar(credencial({ cuenta: 'nueva@ipss.cl' }));

      expect(servicio.credencial('google')?.cuenta).toBe('nueva@ipss.cl');
    });

    it('recupera las credenciales guardadas del dispositivo', async () => {
      await servicio.conectar(credencial());
      servicio.olvidar();

      await servicio.cargarCredenciales();

      expect(servicio.credencial('google')?.cuenta).toBe('diego@ipss.cl');
    });

    it('una credencial vencida no se considera vigente', async () => {
      await servicio.conectar(
        credencial({ expiraEn: new Date(Date.now() - 1_000).toISOString() }),
      );

      expect(servicio.credencial('google')).toBeNull();
      expect(servicio.credencialVencida('google')).toBe(true);
    });

    it('una credencial sin fecha de expiración se considera vigente', async () => {
      await servicio.conectar(credencial({ expiraEn: null }));

      expect(servicio.credencial('google')).not.toBeNull();
      expect(servicio.credencialVencida('google')).toBe(false);
    });

    it('desconectar borra la credencial del dispositivo', async () => {
      await servicio.conectar(credencial());

      await servicio.desconectar('google');
      servicio.olvidar();
      await servicio.cargarCredenciales();

      expect(servicio.credencial('google')).toBeNull();
    });

    it('olvidar vacía la memoria pero deja el token guardado', async () => {
      // Es la diferencia que evita que cerrar sesión desconecte la cuenta de
      // Google del usuario para siempre.
      await servicio.conectar(credencial());

      servicio.olvidar();
      expect(servicio.credencial('google')).toBeNull();

      await servicio.cargarCredenciales();
      expect(servicio.credencial('google')).not.toBeNull();
    });

    it('el archivo .ics figura siempre conectado: no necesita cuenta', () => {
      const ics = servicio.estadoProveedores().find((item) => item.proveedor === 'ics');

      expect(ics?.conectado).toBe(true);
    });

    it('informa los tres proveedores con su nombre legible', () => {
      const estado = servicio.estadoProveedores();

      expect(estado.map((item) => item.proveedor)).toEqual(['google', 'outlook', 'ics']);
      expect(estado[0].nombre).toBe('Google Calendar');
      expect(estado[1].nombre).toBe('Outlook Calendar');
    });

    it('sin sesión abierta no se escribe nada', async () => {
      await auth.cerrarSesion();

      expect(await servicio.conectar(credencial())).toBe(false);
    });
  });

  describe('traductor de Google', () => {
    it('convierte un evento con hora', () => {
      const convertido = servicio.desdeGoogle({
        id: 'abc123',
        status: 'confirmed',
        summary: 'Reunión de coordinación',
        description: 'Revisión del avance',
        location: 'Sala 204',
        start: { dateTime: '2026-03-15T19:00:00Z' },
        end: { dateTime: '2026-03-15T20:00:00Z' },
        attendees: [{ email: 'claudio@ipss.cl' }, { email: 'diego@ipss.cl' }],
        updated: '2026-03-10T12:00:00Z',
      });

      expect(convertido).toMatchObject({
        id: 'abc123',
        titulo: 'Reunión de coordinación',
        lugar: 'Sala 204',
        todoElDia: false,
        asistentes: ['claudio@ipss.cl', 'diego@ipss.cl'],
      });
      expect(convertido?.inicio).toBe('2026-03-15T19:00:00.000Z');
    });

    it('un evento de todo el día no se corre de día', () => {
      // El error clásico: `new Date("2026-03-15")` es medianoche UTC, que en
      // Chile cae el 14 por la tarde. Se construye por componentes para que la
      // fecha local siga siendo el 15.
      const convertido = servicio.desdeGoogle({
        summary: 'Feriado',
        start: { date: '2026-03-15' },
        end: { date: '2026-03-16' },
      });

      expect(convertido?.todoElDia).toBe(true);
      expect(new Date(convertido!.inicio).getDate()).toBe(15);
      expect(new Date(convertido!.inicio).getMonth()).toBe(2);
    });

    it('descarta los eventos cancelados en el origen', () => {
      expect(servicio.desdeGoogle({ status: 'cancelled', id: 'abc' })).toBeNull();
    });

    it('descarta un evento sin título', () => {
      expect(
        servicio.desdeGoogle({ summary: '   ', start: { dateTime: '2026-03-15T19:00:00Z' } }),
      ).toBeNull();
    });

    it('descarta un evento sin fecha de inicio', () => {
      expect(servicio.desdeGoogle({ summary: 'Sin fecha' })).toBeNull();
    });

    it('descarta una fecha ilegible', () => {
      expect(
        servicio.desdeGoogle({ summary: 'Rara', start: { dateTime: 'el martes' } }),
      ).toBeNull();
    });

    it('inventa una hora de fin cuando falta', () => {
      const convertido = servicio.desdeGoogle({
        summary: 'Sin fin',
        start: { dateTime: '2026-03-15T19:00:00Z' },
      });

      expect(convertido?.fin).toBe('2026-03-15T20:00:00.000Z');
    });

    it('descarta asistentes sin correo válido', () => {
      const convertido = servicio.desdeGoogle({
        summary: 'Con invitados',
        start: { dateTime: '2026-03-15T19:00:00Z' },
        attendees: [{ email: 'bueno@ipss.cl' }, { email: 'sin-arroba' }, {}, 'texto'],
      });

      expect(convertido?.asistentes).toEqual(['bueno@ipss.cl']);
    });

    it('descarta cualquier cosa que no sea un objeto', () => {
      expect(servicio.desdeGoogle(null)).toBeNull();
      expect(servicio.desdeGoogle('evento')).toBeNull();
    });

    it('escribe el formato que Google espera', () => {
      const cuerpo = servicio.aGoogle(
        crearEventoExterno({
          titulo: 'Taller',
          inicio: '2026-03-15T19:00:00.000Z',
          fin: '2026-03-15T20:00:00.000Z',
          lugar: 'Sala 204',
          asistentes: ['claudio@ipss.cl'],
        }),
      );

      expect(cuerpo).toMatchObject({
        summary: 'Taller',
        location: 'Sala 204',
        start: { dateTime: '2026-03-15T19:00:00.000Z', timeZone: 'UTC' },
        attendees: [{ email: 'claudio@ipss.cl' }],
      });
    });

    it('un evento de todo el día se escribe con date y no con dateTime', () => {
      const cuerpo = servicio.aGoogle(crearEventoExterno({ todoElDia: true })) as {
        start: Record<string, string>;
      };

      expect(cuerpo.start['date']).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(cuerpo.start['dateTime']).toBeUndefined();
    });

    it('ida y vuelta por Google conserva lo esencial', () => {
      const original = crearEventoExterno({
        titulo: 'Reunión de coordinación',
        inicio: '2026-03-15T19:00:00.000Z',
        fin: '2026-03-15T20:00:00.000Z',
        lugar: 'Sala 204',
        asistentes: ['claudio@ipss.cl'],
      });

      const vuelta = servicio.desdeGoogle(servicio.aGoogle(original));

      expect(vuelta).toMatchObject({
        titulo: original.titulo,
        inicio: original.inicio,
        fin: original.fin,
        lugar: original.lugar,
        asistentes: original.asistentes,
      });
    });
  });

  describe('traductor de Outlook', () => {
    it('convierte un evento de Graph', () => {
      const convertido = servicio.desdeOutlook({
        id: 'AAMkAD',
        subject: 'Revisión del examen',
        body: { contentType: 'html', content: '<p>Traer el informe</p>' },
        start: { dateTime: '2026-03-15T19:00:00.0000000', timeZone: 'UTC' },
        end: { dateTime: '2026-03-15T20:00:00.0000000', timeZone: 'UTC' },
        isAllDay: false,
        location: { displayName: 'Sala 204' },
        attendees: [{ emailAddress: { address: 'claudio@ipss.cl' }, type: 'required' }],
        lastModifiedDateTime: '2026-03-10T12:00:00Z',
      });

      expect(convertido).toMatchObject({
        id: 'AAMkAD',
        titulo: 'Revisión del examen',
        lugar: 'Sala 204',
        asistentes: ['claudio@ipss.cl'],
      });
      // La `Z` la pone el traductor: Graph manda la hora sin indicador de zona.
      expect(convertido?.inicio).toBe('2026-03-15T19:00:00.000Z');
    });

    it('quita las etiquetas HTML de la descripción', () => {
      const convertido = servicio.desdeOutlook({
        subject: 'Con HTML',
        body: { contentType: 'html', content: '<p><b>Traer</b> el informe</p>' },
        start: { dateTime: '2026-03-15T19:00:00.0000000', timeZone: 'UTC' },
      });

      expect(convertido?.descripcion).toBe('Traer el informe');
    });

    it('usa bodyPreview cuando no hay cuerpo', () => {
      const convertido = servicio.desdeOutlook({
        subject: 'Sin cuerpo',
        bodyPreview: 'Resumen corto',
        start: { dateTime: '2026-03-15T19:00:00.0000000', timeZone: 'UTC' },
      });

      expect(convertido?.descripcion).toBe('Resumen corto');
    });

    it('respeta una hora que ya trae zona', () => {
      const convertido = servicio.desdeOutlook({
        subject: 'Con zona',
        start: { dateTime: '2026-03-15T19:00:00-03:00', timeZone: 'America/Santiago' },
      });

      expect(convertido?.inicio).toBe('2026-03-15T22:00:00.000Z');
    });

    it('marca los eventos de todo el día', () => {
      const convertido = servicio.desdeOutlook({
        subject: 'Feriado',
        isAllDay: true,
        start: { dateTime: '2026-03-15T00:00:00.0000000', timeZone: 'UTC' },
      });

      expect(convertido?.todoElDia).toBe(true);
    });

    it('descarta un evento sin asunto', () => {
      expect(
        servicio.desdeOutlook({ start: { dateTime: '2026-03-15T19:00:00.0000000' } }),
      ).toBeNull();
    });

    it('descarta un evento sin inicio', () => {
      expect(servicio.desdeOutlook({ subject: 'Sin fecha' })).toBeNull();
    });

    it('escribe el formato que Graph espera', () => {
      const cuerpo = servicio.aOutlook(
        crearEventoExterno({
          titulo: 'Taller',
          inicio: '2026-03-15T19:00:00.000Z',
          lugar: 'Sala 204',
          asistentes: ['claudio@ipss.cl'],
        }),
      );

      expect(cuerpo).toMatchObject({
        subject: 'Taller',
        body: { contentType: 'text' },
        start: { dateTime: '2026-03-15T19:00:00.000Z', timeZone: 'UTC' },
        location: { displayName: 'Sala 204' },
        attendees: [{ emailAddress: { address: 'claudio@ipss.cl' }, type: 'required' }],
      });
    });

    it('ida y vuelta por Outlook conserva lo esencial', () => {
      const original = crearEventoExterno({
        titulo: 'Revisión',
        inicio: '2026-03-15T19:00:00.000Z',
        fin: '2026-03-15T20:00:00.000Z',
        descripcion: 'Traer el informe',
        lugar: 'Sala 204',
      });

      const vuelta = servicio.desdeOutlook(servicio.aOutlook(original));

      expect(vuelta).toMatchObject({
        titulo: original.titulo,
        inicio: original.inicio,
        fin: original.fin,
        descripcion: original.descripcion,
        lugar: original.lugar,
      });
    });
  });

  describe('lectura del calendario externo', () => {
    it('sin credencial no sale a la red y lo explica', async () => {
      const lectura = await servicio.listarExternos('google');

      expect(lectura.ok).toBe(false);
      expect(lectura.codigo).toBe('sin-credencial');
      expect(api.peticion).not.toHaveBeenCalled();
    });

    it('con la credencial vencida pide reconectar', async () => {
      await servicio.conectar(credencial({ expiraEn: new Date(Date.now() - 1_000).toISOString() }));

      const lectura = await servicio.listarExternos('google');

      expect(lectura.codigo).toBe('credencial-vencida');
      expect(lectura.mensaje).toContain('Vuelve a conectarla');
    });

    it('manda el token por cabecera y nunca en la URL', async () => {
      await servicio.conectar(credencial({ token: 'ya29.secreto' }));
      api.peticion.mockResolvedValue(respuesta({ items: [] }));

      await servicio.listarExternos('google');

      expect(cabecerasEnviadas()['Authorization']).toBe('Bearer ya29.secreto');
      // La cadena de consulta queda en los registros de los intermediarios.
      expect(String(api.peticion.mock.calls[0][1])).not.toContain('ya29.secreto');
    });

    it('acota la consulta de Google con una ventana de fechas', async () => {
      await servicio.conectar(credencial());
      api.peticion.mockResolvedValue(respuesta({ items: [] }));

      await servicio.listarExternos('google');
      const url = String(api.peticion.mock.calls[0][1]);

      expect(url.startsWith('https://www.googleapis.com/calendar/v3/calendars/primary/events')).toBe(true);
      expect(url).toContain('timeMin=');
      expect(url).toContain('timeMax=');
      expect(url).toContain('singleEvents=true');
    });

    it('pide a Graph las horas en UTC', async () => {
      await servicio.conectar(credencial({ proveedor: 'outlook' }));
      api.peticion.mockResolvedValue(respuesta({ value: [] }));

      await servicio.listarExternos('outlook');

      expect(cabecerasEnviadas()['Prefer']).toBe('outlook.timezone="UTC"');
      expect(String(api.peticion.mock.calls[0][1])).toContain('graph.microsoft.com/v1.0/me/calendarview');
    });

    it('lee la lista de Google en items', async () => {
      await servicio.conectar(credencial());
      api.peticion.mockResolvedValue(
        respuesta({
          items: [
            { summary: 'Uno', start: { dateTime: '2026-03-15T19:00:00Z' } },
            { summary: 'Dos', start: { dateTime: '2026-03-16T19:00:00Z' } },
          ],
        }),
      );

      const lectura = await servicio.listarExternos('google');

      expect(lectura.ok).toBe(true);
      expect(lectura.eventos).toHaveLength(2);
    });

    it('lee la lista de Graph en value', async () => {
      await servicio.conectar(credencial({ proveedor: 'outlook' }));
      api.peticion.mockResolvedValue(
        respuesta({
          value: [{ subject: 'Uno', start: { dateTime: '2026-03-15T19:00:00.0000000' } }],
        }),
      );

      expect((await servicio.listarExternos('outlook')).eventos).toHaveLength(1);
    });

    it('cuenta los eventos mal formados en vez de perder toda la lectura', async () => {
      await servicio.conectar(credencial());
      api.peticion.mockResolvedValue(
        respuesta({
          items: [
            { summary: 'Bueno', start: { dateTime: '2026-03-15T19:00:00Z' } },
            { summary: '' },
            { status: 'cancelled' },
          ],
        }),
      );

      const lectura = await servicio.listarExternos('google');

      expect(lectura.eventos).toHaveLength(1);
      expect(lectura.descartados).toBe(2);
    });

    it('traduce un 401 a credencial vencida', async () => {
      await servicio.conectar(credencial());
      api.peticion.mockResolvedValue(respuesta(null, false, 'no-autorizado'));

      expect((await servicio.listarExternos('google')).codigo).toBe('credencial-vencida');
    });

    it('traduce la falta de red a sin-conexion', async () => {
      await servicio.conectar(credencial());
      api.peticion.mockResolvedValue(respuesta(null, false, 'sin-conexion'));

      expect((await servicio.listarExternos('google')).codigo).toBe('sin-conexion');
    });

    it('una respuesta con forma inesperada no revienta', async () => {
      await servicio.conectar(credencial());
      api.peticion.mockResolvedValue(respuesta({ inesperado: true }));

      const lectura = await servicio.listarExternos('google');

      expect(lectura.ok).toBe(true);
      expect(lectura.eventos).toEqual([]);
    });

    it('anota la última sincronización del proveedor', async () => {
      await servicio.conectar(credencial());
      api.peticion.mockResolvedValue(respuesta({ items: [] }));

      await servicio.listarExternos('google');
      const estado = servicio.estadoProveedores().find((item) => item.proveedor === 'google');

      expect(estado?.ultimaSincronizacion).toBeTruthy();
    });

    it('para un .ics remite a la importación de archivo', async () => {
      const lectura = await servicio.listarExternos('ics');

      expect(lectura.ok).toBe(false);
      expect(lectura.mensaje).toContain('archivo');
      expect(api.peticion).not.toHaveBeenCalled();
    });
  });

  describe('creación en el calendario externo', () => {
    it('envía el evento y devuelve el identificador asignado', async () => {
      await servicio.conectar(credencial());
      api.peticion.mockResolvedValue(respuesta({ id: 'nuevo-en-google' }));

      const resultado = await servicio.crearExterno('google', crearEventoExterno());

      expect(resultado.ok).toBe(true);
      expect(resultado.id).toBe('nuevo-en-google');
      expect(api.peticion.mock.calls[0][0]).toBe('POST');
    });

    it('sin credencial no intenta la creación', async () => {
      const resultado = await servicio.crearExterno('outlook', crearEventoExterno());

      expect(resultado.ok).toBe(false);
      expect(resultado.codigo).toBe('sin-credencial');
      expect(api.peticion).not.toHaveBeenCalled();
    });

    it('un .ics no se envía: se descarga', async () => {
      const resultado = await servicio.crearExterno('ics', crearEventoExterno());

      expect(resultado.ok).toBe(false);
      expect(resultado.mensaje).toContain('no se envía');
    });

    it('tolera una respuesta sin identificador', async () => {
      await servicio.conectar(credencial());
      api.peticion.mockResolvedValue(respuesta({ sinId: true }));

      const resultado = await servicio.crearExterno('google', crearEventoExterno());

      expect(resultado.ok).toBe(true);
      expect(resultado.id).toBeNull();
    });

    it('informa el fallo cuando el proveedor rechaza', async () => {
      await servicio.conectar(credencial());
      api.peticion.mockResolvedValue(respuesta(null, false, 'error-servidor'));

      expect((await servicio.crearExterno('google', crearEventoExterno())).ok).toBe(false);
    });
  });

  describe('archivo .ics', () => {
    it('exporta un calendario válido', () => {
      const contenido = servicio.exportarIcs([
        crearEvento({ titulo: 'Defensa de título', lugar: crearLugar() }),
      ]);

      expect(contenido).toContain('BEGIN:VCALENDAR');
      expect(contenido).toContain('SUMMARY:Defensa de título');
      expect(contenido).toContain('END:VCALENDAR');
    });

    it('importa lo que exporta', () => {
      const contenido = servicio.exportarIcs([
        crearEvento({ titulo: 'Taller', inicio: '2026-03-15T19:00:00.000Z', fin: '2026-03-15T20:00:00.000Z' }),
      ]);

      const lectura = servicio.importarIcs(contenido);

      expect(lectura.ok).toBe(true);
      expect(lectura.eventos[0]).toMatchObject({
        titulo: 'Taller',
        inicio: '2026-03-15T19:00:00.000Z',
      });
    });

    it('rechaza un archivo que no es un calendario', () => {
      const lectura = servicio.importarIcs('esto no es un calendario');

      expect(lectura.ok).toBe(false);
      expect(lectura.codigo).toBe('formato-invalido');
    });

    it('rechaza un calendario sin eventos', () => {
      expect(servicio.importarIcs('BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n').ok).toBe(false);
    });

    it('el lugar del evento local viaja como una sola línea', () => {
      const externo = servicio.aEventoExterno(
        crearEvento({ lugar: crearLugar({ nombre: 'Sala 204', direccion: 'Lord Cochrane 325' }) }),
      );

      expect(externo.lugar).toBe('Sala 204, Lord Cochrane 325');
    });

    it('un evento sin lugar viaja con el campo vacío', () => {
      expect(servicio.aEventoExterno(crearEvento({ lugar: null })).lugar).toBe('');
    });
  });

  describe('mensajes para la interfaz', () => {
    it('resume una importación con omitidos', () => {
      const resultado = servicio.resultadoImportacion(
        'google',
        { ok: true, codigo: 'ok', mensaje: '', eventos: [], descartados: 0 },
        3,
        2,
      );

      expect(resultado.mensaje).toContain('3');
      expect(resultado.mensaje).toContain('ya estaban');
    });

    it('resume una importación limpia nombrando al proveedor', () => {
      const resultado = servicio.resultadoImportacion(
        'outlook',
        { ok: true, codigo: 'ok', mensaje: '', eventos: [], descartados: 0 },
        4,
        0,
      );

      expect(resultado.mensaje).toContain('Outlook Calendar');
    });

    it('conserva el mensaje del fallo cuando la lectura falló', () => {
      const resultado = servicio.resultadoImportacion(
        'google',
        { ok: false, codigo: 'sin-conexion', mensaje: 'Sin conexión', eventos: [], descartados: 0 },
        0,
        0,
      );

      expect(resultado.ok).toBe(false);
      expect(resultado.mensaje).toBe('Sin conexión');
    });

    it('una exportación con fallidos no se declara correcta', () => {
      const resultado = servicio.resultadoExportacion('google', 2, 1);

      expect(resultado.ok).toBe(false);
      expect(resultado.mensaje).toContain('pendientes');
    });
  });
});
