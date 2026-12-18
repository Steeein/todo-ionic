import { Injectable, inject } from '@angular/core';

import { RegistroService } from '../core/registro.service';
import { RendimientoService } from '../core/rendimiento.service';
import { CoordenadasEvento, Evento } from '../models/evento.model';
import { ApiService } from './api.service';

/** Lugar devuelto por la API de geocodificación. */
export interface LugarSugerido {
  nombre: string;
  direccion: string;
  latitud: number;
  longitud: number;
  /** Tipo que informa el servicio: `restaurant`, `university`, `park`… */
  categoria: string;
}

/** Evento de la agenda propuesto como parecido a otro. */
export interface EventoSugerido {
  evento: Evento;
  /** Puntaje de 0 a 100; cuanto más alto, más se parece. */
  afinidad: number;
  /** Por qué se parece, en palabras, para poder mostrarlo. */
  motivo: string;
}

export interface RespuestaLugar<T> {
  ok: boolean;
  mensaje: string;
  datos: T;
}

/**
 * Información adicional de los lugares, desde una API externa.
 *
 * El enunciado pide "ampliar la integración con APIs externas para obtener
 * información adicional sobre eventos, como detalles de ubicación y
 * recomendaciones de eventos similares". Son dos problemas distintos y se
 * resuelven de dos maneras distintas a propósito:
 *
 *  - **Detalles de ubicación**: los aporta un servicio externo. Se usa
 *    Nominatim, el buscador de OpenStreetMap. Se eligió por tres razones
 *    concretas: es HTTPS, no pide clave —lo que permite que la corrección del
 *    trabajo y las pruebas se ejecuten en cualquier equipo— y devuelve los
 *    nombres administrativos en español. Es el mismo criterio con el que en la
 *    Unidad 3 se escogió JSONPlaceholder.
 *  - **Recomendaciones**: se calculan **en el dispositivo**, sobre los eventos
 *    que el usuario ya tiene. Mandar su agenda a un servicio externo para que
 *    sugiera algo habría significado sacar del teléfono exactamente los datos
 *    que la Unidad 3 se preocupó de cifrar. Un cálculo local no necesita red,
 *    responde al instante y no expone nada.
 *
 * Las lecturas pasan por la caché de `ApiService`: la misma coordenada
 * consultada por varias tarjetas de la lista gasta una sola petición, y la
 * segunda visita a la pantalla no gasta ninguna.
 */
@Injectable({ providedIn: 'root' })
export class LugarService {
  static readonly BASE = 'https://nominatim.openstreetmap.org';
  /** Las direcciones no cambian: media hora de vigencia es conservadora. */
  static readonly CACHE_MS = 30 * 60_000;

  private readonly api = inject(ApiService);
  private readonly registro = inject(RegistroService);
  private readonly rendimiento = inject(RendimientoService);

  constructor() {
    this.rendimiento.definirUmbral('lugar:describir', 6_000);
    this.rendimiento.definirUmbral('lugar:buscar', 6_000);
  }

  /**
   * Describe unas coordenadas: devuelve la dirección legible del punto.
   *
   * Se redondean las coordenadas a cinco decimales antes de consultar. No es
   * una pérdida: cinco decimales son algo más de un metro, por debajo de lo
   * que el GPS de un teléfono distingue. A cambio, dos lecturas del mismo
   * lugar separadas por el ruido del sensor caen en la misma clave de caché en
   * vez de provocar dos peticiones.
   */
  async describir(coordenadas: CoordenadasEvento): Promise<RespuestaLugar<string | null>> {
    return this.rendimiento.medir('lugar:describir', async () => {
      const latitud = this.redondear(coordenadas.latitud);
      const longitud = this.redondear(coordenadas.longitud);

      const parametros = new URLSearchParams({
        format: 'jsonv2',
        lat: String(latitud),
        lon: String(longitud),
        zoom: '16',
        'accept-language': 'es',
      });

      const respuesta = await this.api.peticion<Record<string, unknown>>(
        'GET',
        `${LugarService.BASE}/reverse?${parametros.toString()}`,
        undefined,
        { cacheMs: LugarService.CACHE_MS, etiqueta: 'lugar:describir' },
      );

      if (!respuesta.ok || !respuesta.datos) {
        this.registro.aviso('Lugar', 'No se pudo describir la ubicación', {
          codigo: respuesta.codigo,
        });
        return { ok: false, mensaje: respuesta.mensaje, datos: null };
      }

      const descripcion = this.direccionLegible(respuesta.datos);
      if (!descripcion) {
        return {
          ok: false,
          mensaje: 'El servicio no reconoció esa ubicación.',
          datos: null,
        };
      }

      return { ok: true, mensaje: 'Ubicación descrita.', datos: descripcion };
    });
  }

  /**
   * Busca lugares por nombre para completar el campo "lugar" del formulario.
   * Devuelve como máximo cinco: una lista más larga en un teléfono obliga a
   * desplazarse y deja de ayudar.
   */
  async buscar(texto: string): Promise<RespuestaLugar<LugarSugerido[]>> {
    const consulta = (texto ?? '').trim();
    // Menos de tres caracteres devuelve medio mundo y gasta una petición
    // inútil: se corta antes de salir a la red.
    if (consulta.length < 3) {
      return { ok: false, mensaje: 'Escribe al menos tres letras.', datos: [] };
    }

    return this.rendimiento.medir('lugar:buscar', async () => {
      const parametros = new URLSearchParams({
        format: 'jsonv2',
        q: consulta,
        limit: '5',
        'accept-language': 'es',
      });

      const respuesta = await this.api.peticion<unknown>(
        'GET',
        `${LugarService.BASE}/search?${parametros.toString()}`,
        undefined,
        { cacheMs: LugarService.CACHE_MS, etiqueta: 'lugar:buscar' },
      );

      if (!respuesta.ok || !Array.isArray(respuesta.datos)) {
        return { ok: false, mensaje: respuesta.mensaje, datos: [] };
      }

      const lugares = respuesta.datos
        .map((crudo) => this.aLugarSugerido(crudo))
        .filter((lugar): lugar is LugarSugerido => lugar !== null);

      return {
        ok: true,
        mensaje: lugares.length ? `${lugares.length} resultado(s).` : 'Sin resultados.',
        datos: lugares,
      };
    });
  }

  /**
   * Propone eventos parecidos a uno dado, de entre los que el usuario ya tiene.
   *
   * El puntaje suma tres señales, de la más fuerte a la más débil:
   *
   *  - **etiquetas compartidas** (hasta 50 puntos): es lo que el propio usuario
   *    declaró sobre el evento, así que es la señal más fiable;
   *  - **cercanía geográfica** (hasta 30): misma sala, mismo edificio, misma
   *    ciudad. Se mide con la fórmula del semiverseno sobre las coordenadas;
   *  - **palabras del título en común** (hasta 20), descartando las palabras
   *    vacías del español, que si no acaban emparejando cualquier par de
   *    eventos por un "de" o un "la".
   *
   * Sólo se devuelven los que superan 20 puntos: por debajo de eso la
   * sugerencia es ruido, y una recomendación mala cuesta más confianza de la
   * que gana una buena.
   */
  recomendarSimilares(referencia: Evento, agenda: Evento[], maximo = 3): EventoSugerido[] {
    const candidatos = agenda.filter(
      (evento) => evento.id !== referencia.id && evento.estado !== 'cancelado',
    );

    const puntuados = candidatos
      .map((evento) => this.puntuar(referencia, evento))
      .filter((sugerido): sugerido is EventoSugerido => sugerido !== null)
      .sort((a, b) => b.afinidad - a.afinidad);

    return puntuados.slice(0, maximo);
  }

  /**
   * Distancia en metros entre dos puntos (fórmula del semiverseno).
   * Pública porque la usan tanto las recomendaciones como las pruebas, que la
   * verifican contra distancias conocidas.
   */
  distanciaMetros(a: CoordenadasEvento, b: CoordenadasEvento): number {
    const radioTierra = 6_371_000;
    const radianes = (grados: number) => (grados * Math.PI) / 180;

    const dLat = radianes(b.latitud - a.latitud);
    const dLon = radianes(b.longitud - a.longitud);
    const lat1 = radianes(a.latitud);
    const lat2 = radianes(b.latitud);

    const h =
      Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
    return Math.round(2 * radioTierra * Math.asin(Math.min(1, Math.sqrt(h))));
  }

  // --- Internos -----------------------------------------------------------

  private puntuar(referencia: Evento, candidato: Evento): EventoSugerido | null {
    const motivos: string[] = [];
    let afinidad = 0;

    const etiquetasComunes = referencia.etiquetas.filter((etiqueta) =>
      candidato.etiquetas.some((otra) => otra.toLowerCase() === etiqueta.toLowerCase()),
    );
    if (etiquetasComunes.length) {
      afinidad += Math.min(50, etiquetasComunes.length * 25);
      motivos.push(`comparte ${etiquetasComunes.join(', ')}`);
    }

    const puntoA = referencia.lugar?.coordenadas;
    const puntoB = candidato.lugar?.coordenadas;
    if (puntoA && puntoB) {
      const metros = this.distanciaMetros(puntoA, puntoB);
      if (metros <= 200) {
        afinidad += 30;
        motivos.push('en el mismo lugar');
      } else if (metros <= 2_000) {
        afinidad += 20;
        motivos.push('a menos de 2 km');
      } else if (metros <= 20_000) {
        afinidad += 10;
        motivos.push('en la misma ciudad');
      }
    } else if (
      referencia.lugar?.nombre &&
      candidato.lugar?.nombre &&
      referencia.lugar.nombre.toLowerCase() === candidato.lugar.nombre.toLowerCase()
    ) {
      afinidad += 25;
      motivos.push('en el mismo lugar');
    }

    const palabras = this.palabrasComunes(referencia.titulo, candidato.titulo);
    if (palabras.length) {
      afinidad += Math.min(20, palabras.length * 10);
      motivos.push(`título parecido (${palabras.join(', ')})`);
    }

    if (afinidad <= 20) {
      return null;
    }

    return {
      evento: candidato,
      afinidad: Math.min(100, afinidad),
      motivo: motivos.join('; '),
    };
  }

  /** Palabras significativas que comparten dos títulos. */
  private palabrasComunes(a: string, b: string): string[] {
    const vacias = new Set([
      'de', 'del', 'la', 'las', 'el', 'los', 'y', 'o', 'en', 'con', 'para', 'por', 'un', 'una',
      'al', 'a', 'sobre', 'the', 'of',
    ]);

    const normalizar = (texto: string): string[] =>
      texto
        .toLowerCase()
        // Se quitan las tildes para que "reunión" y "reunion" emparejen.
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .split(/[^a-z0-9ñ]+/)
        .filter((palabra) => palabra.length > 2 && !vacias.has(palabra));

    const deA = new Set(normalizar(a));
    return [...new Set(normalizar(b))].filter((palabra) => deA.has(palabra));
  }

  private aLugarSugerido(crudo: unknown): LugarSugerido | null {
    if (!crudo || typeof crudo !== 'object') {
      return null;
    }
    const datos = crudo as Record<string, unknown>;

    const latitud = Number(datos['lat']);
    const longitud = Number(datos['lon']);
    if (!Number.isFinite(latitud) || !Number.isFinite(longitud)) {
      return null;
    }

    const completo = typeof datos['display_name'] === 'string' ? datos['display_name'] : '';
    if (!completo) {
      return null;
    }

    const nombre =
      typeof datos['name'] === 'string' && datos['name'] ? datos['name'] : completo.split(',')[0];

    return {
      nombre: nombre.trim(),
      direccion: completo.trim(),
      latitud,
      longitud,
      categoria: typeof datos['type'] === 'string' ? datos['type'] : 'lugar',
    };
  }

  /**
   * Arma una dirección corta y legible a partir de la respuesta.
   *
   * Nominatim devuelve `display_name` con la jerarquía completa, incluido el
   * país y a veces el código postal: demasiado para una tarjeta de teléfono.
   * Se prefieren tres niveles administrativos útiles y se cae a `display_name`
   * sólo si no hay nada mejor.
   */
  private direccionLegible(datos: Record<string, unknown>): string | null {
    const direccion = datos['address'];
    if (direccion && typeof direccion === 'object') {
      const partes = direccion as Record<string, unknown>;
      const candidatas = [
        partes['road'],
        partes['neighbourhood'] ?? partes['suburb'],
        partes['city'] ?? partes['town'] ?? partes['village'] ?? partes['county'],
        partes['state'],
      ]
        .filter((parte): parte is string => typeof parte === 'string' && parte.trim().length > 0)
        .map((parte) => parte.trim());

      const unicas = [...new Set(candidatas)].slice(0, 3);
      if (unicas.length) {
        return unicas.join(', ');
      }
    }

    const completo = datos['display_name'];
    if (typeof completo === 'string' && completo.trim()) {
      return completo.split(',').slice(0, 3).join(',').trim();
    }
    return null;
  }

  private redondear(valor: number): number {
    return Math.round(valor * 100_000) / 100_000;
  }
}
