import {
  aFechaIcs,
  aFechaIcsDia,
  desdeFechaIcs,
  desescaparIcs,
  desplegar,
  escaparIcs,
  generarIcs,
  leerIcs,
  plegar,
} from './ics';
import { crearEventoExterno } from '../testing/fabricas';

/**
 * Pruebas del formato iCalendar.
 *
 * Son funciones puras, así que las pruebas pueden ser exhaustivas sin montar
 * nada: ni TestBed, ni dobles, ni almacenamiento. Eso importa porque aquí se
 * concentran los errores que en una integración real aparecen tarde y mal. Un
 * archivo con los saltos de línea equivocados lo abre Google sin quejarse y lo
 * rechaza Outlook con un mensaje que no menciona los saltos de línea; un
 * título sin escapar se corta por la coma y el usuario pierde media frase sin
 * que nada falle.
 *
 * Cada caso de abajo corresponde a un error que el formato castiga de esa
 * manera silenciosa.
 */
describe('iCalendar (RFC 5545)', () => {
  describe('fechas', () => {
    it('convierte una fecha ISO al formato UTC compacto', () => {
      expect(aFechaIcs('2026-03-15T19:30:00.000Z')).toBe('20260315T193000Z');
    });

    it('convierte a fecha de día completo', () => {
      expect(aFechaIcsDia('2026-03-15T19:30:00.000Z')).toBe('20260315');
    });

    it('rechaza una fecha que no se puede interpretar', () => {
      expect(() => aFechaIcs('el martes')).toThrow();
    });

    it('lee una fecha con indicador de UTC', () => {
      expect(desdeFechaIcs('20260315T193000Z')).toBe('2026-03-15T19:30:00.000Z');
    });

    it('lee una fecha sin zona como hora local', () => {
      const resultado = desdeFechaIcs('20260315T193000');
      const esperado = new Date(2026, 2, 15, 19, 30, 0).toISOString();
      expect(resultado).toBe(esperado);
    });

    it('lee una fecha de día completo sin desplazarla de día', () => {
      // El error clásico es `new Date('2026-03-15')`, que JavaScript lee como
      // medianoche UTC y en Chile cae el 14 por la tarde.
      const resultado = desdeFechaIcs('20260315');
      expect(new Date(resultado!).getDate()).toBe(15);
      expect(new Date(resultado!).getMonth()).toBe(2);
    });

    it('devuelve null cuando el texto no es una fecha', () => {
      expect(desdeFechaIcs('mañana')).toBeNull();
      expect(desdeFechaIcs('')).toBeNull();
    });
  });

  describe('escapes', () => {
    it('escapa coma, punto y coma, barra invertida y salto de línea', () => {
      expect(escaparIcs('Diseño, costos; revisión\\final\nSala 2')).toBe(
        'Diseño\\, costos\\; revisión\\\\final\\nSala 2',
      );
    });

    it('deshace los escapes al leer', () => {
      expect(desescaparIcs('Diseño\\, costos\\; revisión')).toBe('Diseño, costos; revisión');
    });

    it('ida y vuelta devuelve el texto original', () => {
      const original = 'Reunión: diseño, costos; revisión\nSegunda línea';
      expect(desescaparIcs(escaparIcs(original))).toBe(original);
    });
  });

  describe('plegado de líneas', () => {
    it('deja intacta una línea corta', () => {
      expect(plegar('SUMMARY:Breve')).toBe('SUMMARY:Breve');
    });

    it('parte una línea larga y la continúa con un espacio', () => {
      const linea = `DESCRIPTION:${'a'.repeat(200)}`;
      const plegada = plegar(linea);

      expect(plegada).toContain('\r\n ');
      for (const trozo of plegada.split('\r\n')) {
        expect(new TextEncoder().encode(trozo).length).toBeLessThanOrEqual(75);
      }
    });

    it('cuenta octetos y no caracteres', () => {
      // Cada "ñ" ocupa dos octetos en UTF-8: 50 caracteres son 100 octetos y
      // la línea tiene que partirse aunque "sólo" tenga 50 letras.
      const plegada = plegar(`SUMMARY:${'ñ'.repeat(50)}`);
      expect(plegada).toContain('\r\n ');
    });

    it('despliega lo que plegó', () => {
      const original = `DESCRIPTION:${'b'.repeat(160)}`;
      expect(desplegar(plegar(original)).join('')).toBe(original);
    });
  });

  describe('generación', () => {
    it('usa saltos CRLF, como exige la especificación', () => {
      const ics = generarIcs([crearEventoExterno()]);
      expect(ics).toContain('\r\n');
      // Ni un solo \n suelto: eso es lo que rechazan algunos clientes.
      expect(ics.replace(/\r\n/g, '')).not.toContain('\n');
    });

    it('abre y cierra el calendario y el evento', () => {
      const ics = generarIcs([crearEventoExterno()]);
      expect(ics.startsWith('BEGIN:VCALENDAR')).toBe(true);
      expect(ics).toContain('VERSION:2.0');
      expect(ics).toContain('BEGIN:VEVENT');
      expect(ics).toContain('END:VEVENT');
      expect(ics.trimEnd().endsWith('END:VCALENDAR')).toBe(true);
    });

    it('marca VALUE=DATE en los eventos de todo el día', () => {
      const ics = generarIcs([crearEventoExterno({ todoElDia: true })]);
      expect(ics).toContain('DTSTART;VALUE=DATE:');
      expect(ics).toContain('DTEND;VALUE=DATE:');
    });

    it('escapa el título antes de escribirlo', () => {
      const ics = generarIcs([crearEventoExterno({ titulo: 'Diseño, costos; revisión' })]);
      expect(ics).toContain('SUMMARY:Diseño\\, costos\\; revisión');
    });

    it('incluye a los invitados como ATTENDEE con mailto', () => {
      const ics = generarIcs([
        crearEventoExterno({ asistentes: ['claudio@ipss.cl', 'diego@ipss.cl'] }),
      ]);
      expect(ics).toContain('mailto:claudio@ipss.cl');
      expect(ics).toContain('mailto:diego@ipss.cl');
    });

    it('da un UID a cada evento', () => {
      const ics = generarIcs([crearEventoExterno({ id: 'abc' })]);
      expect(ics).toContain('UID:abc@miseventos.ipss.cl');
    });
  });

  describe('lectura', () => {
    const ARCHIVO = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Google Inc//Google Calendar 70.9054//EN',
      'BEGIN:VEVENT',
      'UID:3f8a@google.com',
      'DTSTART:20260315T193000Z',
      'DTEND:20260315T210000Z',
      'SUMMARY:Defensa del examen',
      'DESCRIPTION:Traer el informe\\, el proyecto y la rúbrica',
      'LOCATION:Sala 204',
      'ATTENDEE;CN=Claudio:mailto:claudio@ipss.cl',
      'LAST-MODIFIED:20260310T120000Z',
      'X-MICROSOFT-CDO-BUSYSTATUS:BUSY',
      'SEQUENCE:0',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');

    it('lee los campos principales', () => {
      const [evento] = leerIcs(ARCHIVO);

      expect(evento.id).toBe('3f8a');
      expect(evento.titulo).toBe('Defensa del examen');
      expect(evento.descripcion).toBe('Traer el informe, el proyecto y la rúbrica');
      expect(evento.lugar).toBe('Sala 204');
      expect(evento.inicio).toBe('2026-03-15T19:30:00.000Z');
      expect(evento.fin).toBe('2026-03-15T21:00:00.000Z');
      expect(evento.asistentes).toEqual(['claudio@ipss.cl']);
      expect(evento.actualizadoEn).toBe('2026-03-10T12:00:00.000Z');
    });

    it('ignora las propiedades propias del proveedor en vez de abortar', () => {
      // X-MICROSOFT-CDO-BUSYSTATUS y SEQUENCE están en el archivo y no
      // impiden leerlo. Rechazar el archivo por ellas dejaría la importación
      // inservible contra calendarios reales.
      expect(leerIcs(ARCHIVO)).toHaveLength(1);
    });

    it('da una hora de duración cuando falta DTEND', () => {
      const sinFin = [
        'BEGIN:VCALENDAR',
        'BEGIN:VEVENT',
        'DTSTART:20260315T193000Z',
        'SUMMARY:Sin término',
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n');

      const [evento] = leerIcs(sinFin);
      expect(Date.parse(evento.fin) - Date.parse(evento.inicio)).toBe(3_600_000);
    });

    it('descarta un evento sin título o sin fecha de inicio', () => {
      const incompleto = [
        'BEGIN:VCALENDAR',
        'BEGIN:VEVENT',
        'DTSTART:20260315T193000Z',
        'END:VEVENT',
        'BEGIN:VEVENT',
        'SUMMARY:Sin fecha',
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n');

      expect(leerIcs(incompleto)).toHaveLength(0);
    });

    it('lee varios eventos del mismo archivo', () => {
      const ics = generarIcs([
        crearEventoExterno({ titulo: 'Uno' }),
        crearEventoExterno({ titulo: 'Dos' }),
      ]);
      expect(leerIcs(ics).map((evento) => evento.titulo)).toEqual(['Uno', 'Dos']);
    });

    it('devuelve una lista vacía con un archivo que no es un calendario', () => {
      expect(leerIcs('esto no es un calendario')).toEqual([]);
      expect(leerIcs('')).toEqual([]);
    });
  });

  describe('ida y vuelta', () => {
    it('escribir y volver a leer conserva el contenido', () => {
      // Las fechas van con los milisegundos en cero a propósito: el formato
      // iCalendar tiene resolución de segundo, así que una marca con
      // milisegundos no puede volver idéntica. No es un defecto del código
      // sino del formato, y conviene que la prueba lo diga en vez de
      // esconderlo con una comparación laxa.
      const original = crearEventoExterno({
        id: 'ida-vuelta',
        titulo: 'Reunión: diseño, costos; revisión',
        descripcion: 'Con una línea\ny otra más',
        inicio: '2026-03-15T19:30:00.000Z',
        fin: '2026-03-15T21:00:00.000Z',
        lugar: 'Sala 204, segundo piso',
        asistentes: ['claudio@ipss.cl'],
      });

      const [recuperado] = leerIcs(generarIcs([original]));

      expect(recuperado.titulo).toBe(original.titulo);
      expect(recuperado.descripcion).toBe(original.descripcion);
      expect(recuperado.lugar).toBe(original.lugar);
      expect(recuperado.inicio).toBe(original.inicio);
      expect(recuperado.fin).toBe(original.fin);
      expect(recuperado.asistentes).toEqual(original.asistentes);
    });

    it('pierde los milisegundos, porque el formato sólo llega al segundo', () => {
      const [recuperado] = leerIcs(
        generarIcs([crearEventoExterno({ inicio: '2026-03-15T19:30:27.334Z' })]),
      );
      expect(recuperado.inicio).toBe('2026-03-15T19:30:27.000Z');
    });

    it('conserva un título largo que obligó a plegar la línea', () => {
      const titulo = `Jornada de ${'evaluación '.repeat(12)}final`;
      const [recuperado] = leerIcs(generarIcs([crearEventoExterno({ titulo })]));
      expect(recuperado.titulo).toBe(titulo);
    });
  });
});
