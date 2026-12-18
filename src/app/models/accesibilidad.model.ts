/**
 * Contratos de accesibilidad.
 *
 * El enunciado pide dos cosas distintas que suelen confundirse:
 *
 *  1. **Medidas de accesibilidad**: que la aplicación se pueda usar con lector
 *     de pantalla y sólo con el teclado, y que el usuario pueda ajustarla a su
 *     visión. Eso es `PreferenciasAccesibilidad`.
 *  2. **Auditorías de accesibilidad**: comprobar, de forma automática y
 *     repetible, que lo anterior se cumple de verdad. Eso es
 *     `InformeAccesibilidad`.
 *
 * Lo segundo existe porque lo primero se rompe solo: basta un botón nuevo sin
 * etiqueta para que un lector de pantalla anuncie "botón" y nada más. La
 * auditoría se ejecuta sobre el DOM real y también dentro de las pruebas
 * automatizadas, de modo que esa regresión falla la suite antes de llegar al
 * usuario.
 */

/** Criterio WCAG 2.2 al que responde cada comprobación. */
export interface CriterioWcag {
  /** Numeración oficial, por ejemplo "1.4.3". */
  codigo: string;
  nombre: string;
  /** Nivel de conformidad exigido. La meta del trabajo es AA. */
  nivel: 'A' | 'AA' | 'AAA';
}

export type EstadoComprobacion = 'aprobada' | 'fallida' | 'no-aplicable';

/** Resultado de una comprobación concreta sobre la pantalla analizada. */
export interface ComprobacionAccesibilidad {
  id: string;
  descripcion: string;
  criterio: CriterioWcag;
  estado: EstadoComprobacion;
  /** Qué se encontró; en los fallos, qué elemento y por qué. */
  detalle: string;
  /** Cuántos elementos incumplen. Cero cuando la comprobación aprueba. */
  incumplimientos: number;
}

/** Informe completo de una auditoría. */
export interface InformeAccesibilidad {
  generadoEn: string;
  pantalla: string;
  comprobaciones: ComprobacionAccesibilidad[];
  aprobadas: number;
  fallidas: number;
  noAplicables: number;
  /** Porcentaje de comprobaciones aplicables que aprueban. */
  cumplimiento: number;
}

/**
 * Ajustes que el usuario controla desde la pantalla de accesibilidad.
 *
 * Son preferencias de presentación, no de contenido: ninguna oculta
 * información ni cambia el comportamiento de la aplicación, sólo cómo se ve.
 * Se guardan por usuario y se aplican en el arranque, antes de pintar la
 * primera pantalla, para que nadie vea un parpadeo del tamaño de texto.
 */
export interface PreferenciasAccesibilidad {
  /**
   * Factor de escala del texto, entre 1 y 2. WCAG 1.4.4 exige que la interfaz
   * siga siendo utilizable al 200 %; el tope del control es justamente ése.
   */
  escalaTexto: number;
  /** Paleta de alto contraste (supera 7:1, nivel AAA en 1.4.6). */
  altoContraste: boolean;
  /** Suprime animaciones y transiciones (WCAG 2.3.3). */
  menosMovimiento: boolean;
  /** Subraya todos los enlaces para no depender sólo del color (WCAG 1.4.1). */
  subrayarEnlaces: boolean;
  /** Anuncia los cambios de estado por región `aria-live`. */
  anunciosDeVoz: boolean;
}

/** Valores de partida: la aplicación nace accesible, no hay que configurarla. */
export const PREFERENCIAS_ACCESIBILIDAD_INICIALES: PreferenciasAccesibilidad = {
  escalaTexto: 1,
  altoContraste: false,
  menosMovimiento: false,
  subrayarEnlaces: false,
  anunciosDeVoz: true,
};
