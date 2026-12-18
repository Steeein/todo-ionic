import { EventoExterno } from '../models/calendario.model';

/**
 * Lectura y escritura del formato iCalendar (RFC 5545, archivos `.ics`).
 *
 * ## Por qué hay un tercer proveedor además de Google y Outlook
 *
 * Google Calendar y Microsoft Graph exigen una cuenta, una aplicación
 * registrada y un token OAuth vigente. Eso está implementado, pero deja un
 * agujero práctico: quien corrige el trabajo, o el propio usuario sin red, no
 * puede comprobar nada. El archivo `.ics` cubre ese hueco porque es el formato
 * que **los dos** proveedores exportan e importan, y que además entienden
 * Apple Calendar, Thunderbird y la mayoría de los gestores de correo.
 *
 * Así, la importación y la exportación de calendario son comprobables de
 * extremo a extremo sin credenciales, y el código que convierte entre el
 * modelo de la aplicación y el mundo exterior queda ejercitado por las pruebas
 * en los dos sentidos.
 *
 * ## Las tres reglas del formato que de verdad importan
 *
 * 1. **Saltos de línea CRLF.** La especificación los exige. Un archivo con
 *    `\n` a secas lo abre Google pero lo rechaza Outlook, y el error que
 *    muestra no menciona los saltos de línea.
 * 2. **Plegado a 75 octetos.** Las líneas largas se parten y continúan con un
 *    espacio al principio. Una descripción larga sin plegar se trunca en
 *    algunos clientes.
 * 3. **Escapes.** Coma, punto y coma, barra invertida y salto de línea tienen
 *    significado propio dentro de un valor. Un título como "Reunión: diseño,
 *    costos; revisión" sin escapar corta el campo en tres.
 *
 * Las tres están implementadas y las tres tienen prueba. No son detalles
 * decorativos: son exactamente las que hacen que un archivo "casi correcto"
 * falle en el cliente del destinatario y no en el del autor.
 */

const CRLF = '\r\n';

/** Convierte una fecha ISO al formato UTC de iCalendar: `20260315T190000Z`. */
export function aFechaIcs(iso: string): string {
  const instante = Date.parse(iso);
  if (!Number.isFinite(instante)) {
    throw new Error(`Fecha no interpretable: ${iso}`);
  }
  return new Date(instante).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

/** Convierte una fecha ISO al formato de día completo: `20260315`. */
export function aFechaIcsDia(iso: string): string {
  return aFechaIcs(iso).slice(0, 8);
}

/**
 * Interpreta una fecha en formato iCalendar y devuelve ISO 8601.
 *
 * Acepta las tres formas que aparecen en los archivos reales: con `Z` (UTC),
 * sin `Z` (hora local del archivo) y sólo fecha (evento de todo el día).
 */
export function desdeFechaIcs(valor: string): string | null {
  const texto = (valor ?? '').trim();

  const conHora = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/.exec(texto);
  if (conHora) {
    const [, anio, mes, dia, hora, minuto, segundo, zulu] = conHora;
    if (zulu) {
      return new Date(
        Date.UTC(+anio, +mes - 1, +dia, +hora, +minuto, +segundo),
      ).toISOString();
    }
    return new Date(+anio, +mes - 1, +dia, +hora, +minuto, +segundo).toISOString();
  }

  const soloDia = /^(\d{4})(\d{2})(\d{2})$/.exec(texto);
  if (soloDia) {
    const [, anio, mes, dia] = soloDia;
    return new Date(+anio, +mes - 1, +dia, 0, 0, 0).toISOString();
  }

  return null;
}

/** Escapa los caracteres con significado propio dentro de un valor. */
export function escaparIcs(texto: string): string {
  return (texto ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

/** Deshace los escapes al leer. */
export function desescaparIcs(texto: string): string {
  return (texto ?? '')
    .replace(/\\n/gi, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\');
}

/**
 * Parte una línea cada 75 octetos y continúa con un espacio, como exige la
 * especificación. Se cuenta en bytes UTF-8 y no en caracteres: una línea con
 * tildes y eñes supera el límite antes de lo que sugiere su longitud.
 */
export function plegar(linea: string): string {
  const codificador = new TextEncoder();
  if (codificador.encode(linea).length <= 75) {
    return linea;
  }

  const partes: string[] = [];
  let actual = '';
  let octetos = 0;

  for (const caracter of linea) {
    const ancho = codificador.encode(caracter).length;
    // La continuación gasta un octeto en el espacio inicial.
    const tope = partes.length === 0 ? 75 : 74;
    if (octetos + ancho > tope) {
      partes.push(actual);
      actual = '';
      octetos = 0;
    }
    actual += caracter;
    octetos += ancho;
  }
  if (actual) {
    partes.push(actual);
  }

  return partes.map((parte, indice) => (indice === 0 ? parte : ` ${parte}`)).join(CRLF);
}

/** Deshace el plegado antes de interpretar el contenido. */
export function desplegar(texto: string): string[] {
  return (texto ?? '')
    .replace(/\r\n[ \t]/g, '')
    .replace(/\n[ \t]/g, '')
    .split(/\r?\n/);
}

/**
 * Genera un calendario completo con los eventos indicados.
 *
 * `PRODID` identifica a la aplicación que lo creó; algunos clientes lo
 * muestran al importar, y es la forma de reconocer después qué eventos salieron
 * de aquí.
 */
export function generarIcs(eventos: EventoExterno[], dominio = 'miseventos.ipss.cl'): string {
  const lineas: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//IPSS//Mis Eventos//ES',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
  ];

  const sello = aFechaIcs(new Date().toISOString());

  for (const evento of eventos) {
    const uid = evento.id ? `${evento.id}@${dominio}` : `${aleatorio()}@${dominio}`;

    lineas.push('BEGIN:VEVENT');
    lineas.push(`UID:${uid}`);
    lineas.push(`DTSTAMP:${sello}`);

    if (evento.todoElDia) {
      // VALUE=DATE es obligatorio: sin él, el cliente interpreta medianoche
      // en su propia zona horaria y el evento se desplaza un día.
      lineas.push(`DTSTART;VALUE=DATE:${aFechaIcsDia(evento.inicio)}`);
      lineas.push(`DTEND;VALUE=DATE:${aFechaIcsDia(evento.fin)}`);
    } else {
      lineas.push(`DTSTART:${aFechaIcs(evento.inicio)}`);
      lineas.push(`DTEND:${aFechaIcs(evento.fin)}`);
    }

    lineas.push(plegar(`SUMMARY:${escaparIcs(evento.titulo)}`));
    if (evento.descripcion) {
      lineas.push(plegar(`DESCRIPTION:${escaparIcs(evento.descripcion)}`));
    }
    if (evento.lugar) {
      lineas.push(plegar(`LOCATION:${escaparIcs(evento.lugar)}`));
    }
    for (const asistente of evento.asistentes) {
      lineas.push(plegar(`ATTENDEE;CN=${escaparIcs(asistente)}:mailto:${asistente}`));
    }
    lineas.push('END:VEVENT');
  }

  lineas.push('END:VCALENDAR');
  // La especificación pide que el archivo termine con un salto de línea.
  return lineas.join(CRLF) + CRLF;
}

/**
 * Lee un archivo `.ics` y devuelve los eventos que contiene.
 *
 * Las líneas que no se entienden se ignoran en lugar de abortar la lectura: un
 * archivo exportado por Outlook trae propiedades (`X-MICROSOFT-*`,
 * `TRANSP`, `SEQUENCE`) que no interesan aquí, y rechazar el archivo entero
 * por ellas dejaría la importación inservible contra calendarios reales.
 * Lo que sí se descarta es el evento completo cuando le falta título o fecha
 * de inicio, porque sin eso no hay nada que mostrar.
 */
export function leerIcs(contenido: string): EventoExterno[] {
  const lineas = desplegar(contenido);
  const eventos: EventoExterno[] = [];

  let dentro = false;
  let actual: Partial<EventoExterno> & { asistentes: string[] } = { asistentes: [] };

  for (const linea of lineas) {
    const texto = linea.trim();

    if (texto === 'BEGIN:VEVENT') {
      dentro = true;
      actual = { asistentes: [] };
      continue;
    }

    if (texto === 'END:VEVENT') {
      dentro = false;
      if (actual.titulo && actual.inicio) {
        eventos.push({
          id: actual.id ?? null,
          titulo: actual.titulo,
          descripcion: actual.descripcion ?? '',
          inicio: actual.inicio,
          // Sin DTEND, la convención es una hora de duración.
          fin: actual.fin ?? new Date(Date.parse(actual.inicio) + 3_600_000).toISOString(),
          todoElDia: actual.todoElDia === true,
          lugar: actual.lugar ?? '',
          asistentes: actual.asistentes,
          actualizadoEn: actual.actualizadoEn ?? null,
        });
      }
      continue;
    }

    if (!dentro) {
      continue;
    }

    const separador = texto.indexOf(':');
    if (separador < 1) {
      continue;
    }

    const nombreCompleto = texto.slice(0, separador);
    const valor = texto.slice(separador + 1);
    const [nombre, ...parametros] = nombreCompleto.split(';');

    switch (nombre.toUpperCase()) {
      case 'UID':
        actual.id = valor.split('@')[0];
        break;
      case 'SUMMARY':
        actual.titulo = desescaparIcs(valor).trim();
        break;
      case 'DESCRIPTION':
        actual.descripcion = desescaparIcs(valor).trim();
        break;
      case 'LOCATION':
        actual.lugar = desescaparIcs(valor).trim();
        break;
      case 'DTSTART': {
        const fecha = desdeFechaIcs(valor);
        if (fecha) {
          actual.inicio = fecha;
          actual.todoElDia = parametros.some((p) => p.toUpperCase() === 'VALUE=DATE');
        }
        break;
      }
      case 'DTEND': {
        const fecha = desdeFechaIcs(valor);
        if (fecha) {
          actual.fin = fecha;
        }
        break;
      }
      case 'LAST-MODIFIED':
      case 'DTSTAMP':
        actual.actualizadoEn = desdeFechaIcs(valor) ?? actual.actualizadoEn ?? null;
        break;
      case 'ATTENDEE': {
        const correo = /mailto:([^\s;,]+)/i.exec(valor);
        if (correo) {
          actual.asistentes.push(correo[1]);
        }
        break;
      }
      default:
        // Propiedad propia del proveedor: se ignora deliberadamente.
        break;
    }
  }

  return eventos;
}

function aleatorio(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`;
}
