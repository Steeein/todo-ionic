import { Injectable, inject } from '@angular/core';

import { RegistroService } from '../core/registro.service';
import {
  ComprobacionAccesibilidad,
  CriterioWcag,
  InformeAccesibilidad,
} from '../models/accesibilidad.model';

/** Criterios WCAG 2.2 que esta auditoría comprueba. */
const CRITERIOS: Record<string, CriterioWcag> = {
  textoAlternativo: { codigo: '1.1.1', nombre: 'Contenido no textual', nivel: 'A' },
  informacionYRelaciones: { codigo: '1.3.1', nombre: 'Información y relaciones', nivel: 'A' },
  contraste: { codigo: '1.4.3', nombre: 'Contraste mínimo', nivel: 'AA' },
  redimensionar: { codigo: '1.4.4', nombre: 'Redimensionar el texto', nivel: 'AA' },
  teclado: { codigo: '2.1.1', nombre: 'Teclado', nivel: 'A' },
  saltarBloques: { codigo: '2.4.1', nombre: 'Evitar bloques', nivel: 'A' },
  tituloPagina: { codigo: '2.4.2', nombre: 'Título de la página', nivel: 'A' },
  propositoEnlace: { codigo: '2.4.4', nombre: 'Propósito del enlace', nivel: 'A' },
  focoVisible: { codigo: '2.4.7', nombre: 'Foco visible', nivel: 'AA' },
  tamanoObjetivo: { codigo: '2.5.8', nombre: 'Tamaño del objetivo', nivel: 'AA' },
  idioma: { codigo: '3.1.1', nombre: 'Idioma de la página', nivel: 'A' },
  nombreFuncionValor: { codigo: '4.1.2', nombre: 'Nombre, función, valor', nivel: 'A' },
  mensajesDeEstado: { codigo: '4.1.3', nombre: 'Mensajes de estado', nivel: 'AA' },
};

/** Selector de todo lo que el usuario puede accionar. */
const INTERACTIVOS = [
  'button',
  'a[href]',
  'input:not([type="hidden"])',
  'select',
  'textarea',
  '[role="button"]',
  'ion-button',
  'ion-item[button]',
  'ion-checkbox',
  'ion-toggle',
  'ion-select',
  'ion-input',
  'ion-textarea',
  'ion-segment-button',
  'ion-fab-button',
  'ion-menu-button',
  'ion-back-button',
].join(',');

/**
 * Convierte un color `#rrggbb` o `rgb(...)` en luminancia relativa (WCAG).
 * Exportada porque es una función pura y las pruebas la comprueban contra los
 * valores publicados por el W3C.
 */
export function luminancia(color: string): number | null {
  const canales = aRgb(color);
  if (!canales) {
    return null;
  }

  const lineal = canales.map((valor) => {
    const proporcion = valor / 255;
    return proporcion <= 0.03928
      ? proporcion / 12.92
      : ((proporcion + 0.055) / 1.055) ** 2.4;
  });

  return 0.2126 * lineal[0] + 0.7152 * lineal[1] + 0.0722 * lineal[2];
}

/**
 * Razón de contraste entre dos colores, de 1 a 21.
 *
 * WCAG 1.4.3 exige 4,5:1 para el texto normal y 3:1 para el texto grande;
 * 1.4.6 (AAA) sube a 7:1. La paleta del tema se valida contra estos números en
 * las pruebas, que es la única manera de que un cambio de color que rompa el
 * contraste falle antes de llegar al usuario.
 */
export function razonDeContraste(colorA: string, colorB: string): number | null {
  const a = luminancia(colorA);
  const b = luminancia(colorB);
  if (a === null || b === null) {
    return null;
  }
  const claro = Math.max(a, b);
  const oscuro = Math.min(a, b);
  return Math.round(((claro + 0.05) / (oscuro + 0.05)) * 100) / 100;
}

function aRgb(color: string): [number, number, number] | null {
  const texto = (color ?? '').trim().toLowerCase();

  const hex = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/.exec(texto);
  if (hex) {
    const valor = hex[1];
    const completo =
      valor.length === 3
        ? valor
            .split('')
            .map((caracter) => caracter + caracter)
            .join('')
        : valor;
    return [
      parseInt(completo.slice(0, 2), 16),
      parseInt(completo.slice(2, 4), 16),
      parseInt(completo.slice(4, 6), 16),
    ];
  }

  const rgb = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/.exec(texto);
  if (rgb) {
    return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  }

  return null;
}

/**
 * Auditoría automática de accesibilidad sobre la pantalla que está a la vista.
 *
 * ## Por qué una auditoría propia y no sólo una herramienta externa
 *
 * El enunciado pide "auditorías de accesibilidad periódicas". Herramientas como
 * Lighthouse o axe hacen un trabajo excelente, pero se ejecutan fuera de la
 * aplicación y sobre una página servida: no sirven para que una regresión
 * falle la suite de pruebas, y no sirven en un emulador. Esta auditoría corre
 * **dentro** de la aplicación, sobre el DOM real, y por eso:
 *
 *  - la puede lanzar el usuario desde la pantalla de Accesibilidad;
 *  - la lanzan las pruebas automatizadas, de modo que un botón nuevo sin
 *    etiqueta rompe la compilación y no llega al usuario;
 *  - funciona igual en el navegador y en el teléfono.
 *
 * No reemplaza a la revisión manual con un lector de pantalla —ninguna
 * herramienta automática lo hace, y el informe lo dice— pero cubre justo los
 * incumplimientos que se cuelan al escribir código: la imagen sin `alt`, el
 * botón de sólo icono sin nombre, el encabezado que salta de `h1` a `h3`.
 *
 * ## Cómo lee los resultados
 *
 * Cada comprobación responde a un criterio WCAG numerado, para que el informe
 * sea verificable contra la norma y no una opinión. Una comprobación puede
 * quedar `no-aplicable` cuando en la pantalla no hay nada que comprobar (una
 * pantalla sin imágenes no aprueba ni suspende el criterio de texto
 * alternativo), y esas no cuentan en el porcentaje de cumplimiento.
 */
@Injectable({ providedIn: 'root' })
export class AuditoriaAccesibilidadService {
  private readonly registro = inject(RegistroService);

  /**
   * Ejecuta la auditoría.
   *
   * @param raiz    Elemento a analizar. Por omisión, el documento completo.
   * @param pantalla Nombre con el que se identifica el informe.
   */
  ejecutar(raiz?: ParentNode, pantalla = 'pantalla actual'): InformeAccesibilidad {
    const ambito: ParentNode | null =
      raiz ?? (typeof document !== 'undefined' ? document : null);

    if (!ambito) {
      return this.informeVacio(pantalla);
    }

    const comprobaciones: ComprobacionAccesibilidad[] = [
      this.imagenesConTextoAlternativo(ambito),
      this.controlesConNombre(ambito),
      this.enlacesDescriptivos(ambito),
      this.camposConEtiqueta(ambito),
      this.jerarquiaDeEncabezados(ambito),
      this.idiomaDeclarado(),
      this.tituloDeDocumento(),
      this.puntoDeSalto(ambito),
      this.ordenDeTabulacion(ambito),
      this.regionDeEstado(ambito),
      this.textoEscalable(),
      this.focoVisible(),
      this.tamanoDeObjetivos(ambito),
    ];

    const aprobadas = comprobaciones.filter((item) => item.estado === 'aprobada').length;
    const fallidas = comprobaciones.filter((item) => item.estado === 'fallida').length;
    const noAplicables = comprobaciones.filter((item) => item.estado === 'no-aplicable').length;
    const aplicables = aprobadas + fallidas;

    const informe: InformeAccesibilidad = {
      generadoEn: new Date().toISOString(),
      pantalla,
      comprobaciones,
      aprobadas,
      fallidas,
      noAplicables,
      cumplimiento: aplicables ? Math.round((aprobadas / aplicables) * 100) : 100,
    };

    this.registro.info('Accesibilidad', 'Auditoría ejecutada', {
      pantalla,
      cumplimiento: informe.cumplimiento,
      fallidas,
    });

    return informe;
  }

  /** Vuelca el informe a texto, para adjuntarlo a la documentación. */
  exportar(informe: InformeAccesibilidad): string {
    const lineas = [
      `Auditoría de accesibilidad — ${informe.pantalla}`,
      `Generada: ${informe.generadoEn}`,
      `Cumplimiento: ${informe.cumplimiento}% (${informe.aprobadas} aprobadas, ${informe.fallidas} fallidas, ${informe.noAplicables} no aplicables)`,
      '',
    ];

    for (const comprobacion of informe.comprobaciones) {
      lineas.push(
        `[${comprobacion.estado.toUpperCase()}] WCAG ${comprobacion.criterio.codigo} (${comprobacion.criterio.nivel}) — ${comprobacion.descripcion}`,
      );
      lineas.push(`    ${comprobacion.detalle}`);
    }

    return lineas.join('\n');
  }

  // --- Comprobaciones -----------------------------------------------------

  /** WCAG 1.1.1: toda imagen necesita alternativa textual (o `alt=""` si decora). */
  private imagenesConTextoAlternativo(raiz: ParentNode): ComprobacionAccesibilidad {
    const imagenes = [...raiz.querySelectorAll('img')];
    if (!imagenes.length) {
      return this.noAplica(
        'imagenes-alt',
        'Las imágenes tienen texto alternativo',
        CRITERIOS['textoAlternativo'],
        'La pantalla no contiene imágenes.',
      );
    }

    // `alt=""` es correcto y deliberado para una imagen decorativa: le dice al
    // lector de pantalla que la salte. Lo que falla es que el atributo falte.
    const sinAlt = imagenes.filter((imagen) => !imagen.hasAttribute('alt'));

    return this.resultado(
      'imagenes-alt',
      'Las imágenes tienen texto alternativo',
      CRITERIOS['textoAlternativo'],
      sinAlt.length,
      `${imagenes.length} imagen(es) revisada(s).`,
      sinAlt.map((imagen) => `<img src="${this.recortar(imagen.getAttribute('src'))}">`),
    );
  }

  /** WCAG 4.1.2: todo control necesita un nombre que un lector pueda anunciar. */
  private controlesConNombre(raiz: ParentNode): ComprobacionAccesibilidad {
    const controles = [...raiz.querySelectorAll(INTERACTIVOS)];
    if (!controles.length) {
      return this.noAplica(
        'controles-nombre',
        'Los controles tienen un nombre accesible',
        CRITERIOS['nombreFuncionValor'],
        'La pantalla no contiene controles interactivos.',
      );
    }

    const sinNombre = controles.filter((control) => !this.nombreAccesible(control));

    return this.resultado(
      'controles-nombre',
      'Los controles tienen un nombre accesible',
      CRITERIOS['nombreFuncionValor'],
      sinNombre.length,
      `${controles.length} control(es) revisado(s).`,
      sinNombre.map((control) => this.describir(control)),
    );
  }

  /** WCAG 2.4.4: el texto del enlace debe decir adónde lleva. */
  private enlacesDescriptivos(raiz: ParentNode): ComprobacionAccesibilidad {
    const enlaces = [...raiz.querySelectorAll('a[href]')];
    if (!enlaces.length) {
      return this.noAplica(
        'enlaces-texto',
        'Los enlaces describen su destino',
        CRITERIOS['propositoEnlace'],
        'La pantalla no contiene enlaces.',
      );
    }

    const vagos = new Set(['aquí', 'aqui', 'aca', 'acá', 'clic aquí', 'ver más', 'más', 'link', 'leer más']);
    const malos = enlaces.filter((enlace) => {
      const nombre = (this.nombreAccesible(enlace) ?? '').trim().toLowerCase();
      return !nombre || vagos.has(nombre);
    });

    return this.resultado(
      'enlaces-texto',
      'Los enlaces describen su destino',
      CRITERIOS['propositoEnlace'],
      malos.length,
      `${enlaces.length} enlace(s) revisado(s).`,
      malos.map((enlace) => `<a href="${this.recortar(enlace.getAttribute('href'))}">`),
    );
  }

  /** WCAG 1.3.1: cada campo necesita una etiqueta asociada por programa. */
  private camposConEtiqueta(raiz: ParentNode): ComprobacionAccesibilidad {
    const campos = [
      ...raiz.querySelectorAll('input:not([type="hidden"]), select, textarea, ion-input, ion-textarea, ion-select'),
    ];
    if (!campos.length) {
      return this.noAplica(
        'campos-etiqueta',
        'Los campos de formulario tienen etiqueta',
        CRITERIOS['informacionYRelaciones'],
        'La pantalla no contiene formularios.',
      );
    }

    const sinEtiqueta = campos.filter((campo) => {
      // Los componentes de Ionic exponen `label`, que genera la etiqueta
      // nativa; un `placeholder` NO cuenta: desaparece al escribir y muchos
      // lectores de pantalla no lo anuncian.
      if (campo.hasAttribute('label')) {
        return false;
      }
      if (this.nombreAccesible(campo)) {
        return false;
      }
      const id = campo.getAttribute('id');
      if (id && raiz.querySelector(`label[for="${CSS_escape(id)}"]`)) {
        return false;
      }
      return !campo.closest('label');
    });

    return this.resultado(
      'campos-etiqueta',
      'Los campos de formulario tienen etiqueta',
      CRITERIOS['informacionYRelaciones'],
      sinEtiqueta.length,
      `${campos.length} campo(s) revisado(s).`,
      sinEtiqueta.map((campo) => this.describir(campo)),
    );
  }

  /** WCAG 1.3.1: los encabezados estructuran la página y no deben saltar niveles. */
  private jerarquiaDeEncabezados(raiz: ParentNode): ComprobacionAccesibilidad {
    const encabezados = [...raiz.querySelectorAll('h1, h2, h3, h4, h5, h6')];
    if (!encabezados.length) {
      return this.noAplica(
        'encabezados',
        'La jerarquía de encabezados es coherente',
        CRITERIOS['informacionYRelaciones'],
        'La pantalla no contiene encabezados.',
      );
    }

    const niveles = encabezados.map((encabezado) => Number(encabezado.tagName.slice(1)));
    const problemas: string[] = [];

    for (let i = 1; i < niveles.length; i++) {
      if (niveles[i] - niveles[i - 1] > 1) {
        problemas.push(`h${niveles[i - 1]} → h${niveles[i]}`);
      }
    }

    return this.resultado(
      'encabezados',
      'La jerarquía de encabezados es coherente',
      CRITERIOS['informacionYRelaciones'],
      problemas.length,
      `${encabezados.length} encabezado(s) revisado(s).`,
      problemas.map((salto) => `Salto de nivel: ${salto}`),
    );
  }

  /** WCAG 3.1.1: el idioma decide cómo pronuncia el lector de pantalla. */
  private idiomaDeclarado(): ComprobacionAccesibilidad {
    const idioma =
      typeof document !== 'undefined' ? document.documentElement.getAttribute('lang') : null;

    return this.resultado(
      'idioma',
      'El documento declara su idioma',
      CRITERIOS['idioma'],
      idioma ? 0 : 1,
      idioma ? `El documento declara lang="${idioma}".` : '',
      idioma ? [] : ['<html> sin atributo lang'],
    );
  }

  /** WCAG 2.4.2: el título es lo primero que anuncia un lector al abrir. */
  private tituloDeDocumento(): ComprobacionAccesibilidad {
    const titulo = typeof document !== 'undefined' ? document.title?.trim() : '';
    return this.resultado(
      'titulo',
      'El documento tiene un título descriptivo',
      CRITERIOS['tituloPagina'],
      titulo && titulo.length >= 3 ? 0 : 1,
      titulo ? `Título: "${titulo}".` : '',
      titulo ? [] : ['<title> vacío o ausente'],
    );
  }

  /** WCAG 2.4.1: un enlace de salto evita tabular por todo el menú en cada pantalla. */
  private puntoDeSalto(raiz: ParentNode): ComprobacionAccesibilidad {
    const salto = raiz.querySelector('.salto-contenido, [data-salto-contenido]');
    const principal = raiz.querySelector('main, [role="main"], ion-router-outlet');

    const faltan: string[] = [];
    if (!salto) {
      faltan.push('No hay enlace "Saltar al contenido"');
    }
    if (!principal) {
      faltan.push('No hay región principal identificable');
    }

    return this.resultado(
      'salto-contenido',
      'Se puede saltar directamente al contenido',
      CRITERIOS['saltarBloques'],
      faltan.length,
      faltan.length ? '' : 'Hay enlace de salto y región principal.',
      faltan,
    );
  }

  /**
   * WCAG 2.1.1: un `tabindex` positivo rompe el orden natural de tabulación.
   * Es un error frecuente al intentar "arreglar" el orden a mano, y acaba
   * dejando controles inalcanzables.
   */
  private ordenDeTabulacion(raiz: ParentNode): ComprobacionAccesibilidad {
    const conTabindex = [...raiz.querySelectorAll('[tabindex]')];
    const positivos = conTabindex.filter((elemento) => {
      const valor = Number(elemento.getAttribute('tabindex'));
      return Number.isFinite(valor) && valor > 0;
    });

    return this.resultado(
      'orden-tabulacion',
      'El orden de tabulación sigue el orden del documento',
      CRITERIOS['teclado'],
      positivos.length,
      `${conTabindex.length} elemento(s) con tabindex.`,
      positivos.map((elemento) => `${this.describir(elemento)} tabindex positivo`),
    );
  }

  /** WCAG 4.1.3: los avisos visuales necesitan una región que el lector anuncie. */
  private regionDeEstado(raiz: ParentNode): ComprobacionAccesibilidad {
    const regiones = raiz.querySelectorAll('[aria-live], [role="status"], [role="alert"]');
    return this.resultado(
      'region-estado',
      'Existe una región para anunciar los mensajes de estado',
      CRITERIOS['mensajesDeEstado'],
      regiones.length ? 0 : 1,
      regiones.length ? `${regiones.length} región(es) activa(s).` : '',
      regiones.length ? [] : ['No hay ninguna región aria-live'],
    );
  }

  /** WCAG 1.4.4: la interfaz debe poder ampliarse hasta el 200 %. */
  private textoEscalable(): ComprobacionAccesibilidad {
    if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') {
      return this.noAplica(
        'texto-escalable',
        'El texto se puede ampliar hasta el 200 %',
        CRITERIOS['redimensionar'],
        'No hay estilos calculados en este entorno.',
      );
    }

    const escala = getComputedStyle(document.documentElement)
      .getPropertyValue('--escala-texto')
      .trim();

    // La ausencia de la variable no es un fallo en sí: significa que los
    // estilos aún no se aplicaron (por ejemplo en una prueba de unidad).
    if (!escala) {
      return this.noAplica(
        'texto-escalable',
        'El texto se puede ampliar hasta el 200 %',
        CRITERIOS['redimensionar'],
        'La hoja de estilos del tema no está cargada en este entorno.',
      );
    }

    const valor = Number(escala);
    return this.resultado(
      'texto-escalable',
      'El texto se puede ampliar hasta el 200 %',
      CRITERIOS['redimensionar'],
      Number.isFinite(valor) && valor >= 1 ? 0 : 1,
      `Escala de texto activa: ${escala}.`,
      Number.isFinite(valor) && valor >= 1 ? [] : [`Valor inválido de --escala-texto: ${escala}`],
    );
  }

  /** WCAG 2.4.7: el foco del teclado tiene que verse. */
  private focoVisible(): ComprobacionAccesibilidad {
    if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') {
      return this.noAplica(
        'foco-visible',
        'El foco del teclado es visible',
        CRITERIOS['focoVisible'],
        'No hay estilos calculados en este entorno.',
      );
    }

    const grosor = getComputedStyle(document.documentElement)
      .getPropertyValue('--grosor-foco')
      .trim();

    if (!grosor) {
      return this.noAplica(
        'foco-visible',
        'El foco del teclado es visible',
        CRITERIOS['focoVisible'],
        'La hoja de estilos del tema no está cargada en este entorno.',
      );
    }

    const pixeles = parseFloat(grosor);
    return this.resultado(
      'foco-visible',
      'El foco del teclado es visible',
      CRITERIOS['focoVisible'],
      Number.isFinite(pixeles) && pixeles >= 2 ? 0 : 1,
      `Grosor del indicador de foco: ${grosor}.`,
      Number.isFinite(pixeles) && pixeles >= 2 ? [] : ['El indicador de foco es demasiado fino'],
    );
  }

  /**
   * WCAG 2.5.8: los objetivos táctiles miden al menos 24×24 px.
   *
   * Sólo se puede comprobar con una página realmente dibujada. En jsdom todas
   * las medidas son cero, así que la comprobación se declara no aplicable en
   * lugar de fallar: una prueba que suspende por un detalle del entorno enseña
   * a ignorar los informes.
   */
  private tamanoDeObjetivos(raiz: ParentNode): ComprobacionAccesibilidad {
    const controles = [...raiz.querySelectorAll(INTERACTIVOS)] as HTMLElement[];
    const medibles = controles.filter(
      (control) => typeof control.getBoundingClientRect === 'function',
    );

    const rectangulos = medibles.map((control) => control.getBoundingClientRect());
    const conMedida = rectangulos.filter((rect) => rect.width > 0 && rect.height > 0);

    if (!conMedida.length) {
      return this.noAplica(
        'tamano-objetivo',
        'Los objetivos táctiles miden al menos 24×24 px',
        CRITERIOS['tamanoObjetivo'],
        'La pantalla no está dibujada: no hay medidas que comprobar.',
      );
    }

    const pequenos = conMedida.filter((rect) => rect.width < 24 || rect.height < 24);

    return this.resultado(
      'tamano-objetivo',
      'Los objetivos táctiles miden al menos 24×24 px',
      CRITERIOS['tamanoObjetivo'],
      pequenos.length,
      `${conMedida.length} objetivo(s) medido(s).`,
      pequenos.map((rect) => `Objetivo de ${Math.round(rect.width)}×${Math.round(rect.height)} px`),
    );
  }

  // --- Ayudas -------------------------------------------------------------

  /**
   * Nombre que anunciaría un lector de pantalla.
   *
   * Sigue el orden de precedencia de la especificación de nombres accesibles:
   * `aria-labelledby`, `aria-label`, la etiqueta asociada, el contenido de
   * texto y, al final, `title`. El `placeholder` queda fuera a propósito.
   */
  nombreAccesible(elemento: Element): string | null {
    const porReferencia = elemento.getAttribute('aria-labelledby');
    if (porReferencia) {
      const textos = porReferencia
        .split(/\s+/)
        .map((id) => elemento.ownerDocument?.getElementById(id)?.textContent?.trim() ?? '')
        .filter((texto) => texto.length > 0);
      if (textos.length) {
        return textos.join(' ');
      }
    }

    const etiqueta = elemento.getAttribute('aria-label');
    if (etiqueta?.trim()) {
      return etiqueta.trim();
    }

    const propia = elemento.getAttribute('label');
    if (propia?.trim()) {
      return propia.trim();
    }

    // Etiqueta nativa del lenguaje de marcado: `<label for="...">` o un
    // `<label>` que envuelve al campo. Cuenta como nombre accesible según la
    // especificación, así que omitirla haría que la auditoría denunciara como
    // incumplimiento un formulario perfectamente etiquetado —el falso positivo
    // más caro, porque enseña a ignorar el informe.
    const nativa = this.etiquetaNativa(elemento);
    if (nativa) {
      return nativa;
    }

    const texto = (elemento.textContent ?? '').trim();
    if (texto) {
      return texto;
    }

    const titulo = elemento.getAttribute('title');
    if (titulo?.trim()) {
      return titulo.trim();
    }

    // Último recurso: el control nativo que el componente esconde en su
    // shadow DOM. Varios componentes de Ionic —`ion-menu-button` entre
    // ellos— **trasladan** el `aria-label` de la plantilla al `<button>`
    // interno y lo borran del host, de modo que mirar sólo el host hace que
    // la auditoría denuncie un botón perfectamente etiquetado. Es el mismo
    // falso positivo que el de `<label for>`, por otra vía.
    return this.nombreDelegado(elemento);
  }

  /** Nombre accesible del control nativo que el componente delega al shadow DOM. */
  private nombreDelegado(elemento: Element): string | null {
    const sombra = (elemento as Element & { shadowRoot?: ShadowRoot | null }).shadowRoot;
    if (!sombra) {
      return null;
    }

    const nativo = sombra.querySelector('button, a[href], input, select, textarea, [role]');
    if (!nativo) {
      return null;
    }

    const etiqueta = nativo.getAttribute('aria-label');
    if (etiqueta?.trim()) {
      return etiqueta.trim();
    }

    const titulo = nativo.getAttribute('title');
    return titulo?.trim() ? titulo.trim() : null;
  }

  /**
   * Texto del `<label>` asociado al campo.
   *
   * Busca dentro de la raíz del propio elemento (`getRootNode()`) y no en
   * `document`, para que funcione igual sobre un fragmento suelto —como el que
   * usan las pruebas— y sobre la página montada.
   */
  private etiquetaNativa(elemento: Element): string | null {
    const envolvente = elemento.closest('label');
    if (envolvente?.textContent?.trim()) {
      return envolvente.textContent.trim();
    }

    const id = elemento.getAttribute('id');
    if (!id) {
      return null;
    }

    const raiz = elemento.getRootNode() as ParentNode;
    const etiqueta = raiz.querySelector?.(`label[for="${CSS_escape(id)}"]`);
    return etiqueta?.textContent?.trim() || null;
  }

  private resultado(
    id: string,
    descripcion: string,
    criterio: CriterioWcag,
    incumplimientos: number,
    detalleOk: string,
    ejemplos: string[],
  ): ComprobacionAccesibilidad {
    if (incumplimientos === 0) {
      return {
        id,
        descripcion,
        criterio,
        estado: 'aprobada',
        detalle: detalleOk || 'Sin incumplimientos.',
        incumplimientos: 0,
      };
    }

    // Se muestran como mucho tres ejemplos: una lista de cuarenta elementos
    // no ayuda a corregir, sólo asusta.
    const muestra = ejemplos.slice(0, 3).join(' · ');
    return {
      id,
      descripcion,
      criterio,
      estado: 'fallida',
      detalle: `${incumplimientos} incumplimiento(s)${muestra ? `: ${muestra}` : ''}${
        ejemplos.length > 3 ? ` y ${ejemplos.length - 3} más` : ''
      }.`,
      incumplimientos,
    };
  }

  private noAplica(
    id: string,
    descripcion: string,
    criterio: CriterioWcag,
    detalle: string,
  ): ComprobacionAccesibilidad {
    return { id, descripcion, criterio, estado: 'no-aplicable', detalle, incumplimientos: 0 };
  }

  private describir(elemento: Element): string {
    const etiqueta = elemento.tagName.toLowerCase();
    const prueba = elemento.getAttribute('data-test');
    const clase = elemento.getAttribute('class')?.split(/\s+/)[0];
    if (prueba) {
      return `<${etiqueta} data-test="${prueba}">`;
    }
    return clase ? `<${etiqueta} class="${clase}">` : `<${etiqueta}>`;
  }

  private recortar(valor: string | null): string {
    const texto = valor ?? '';
    return texto.length > 40 ? `${texto.slice(0, 37)}…` : texto;
  }

  private informeVacio(pantalla: string): InformeAccesibilidad {
    return {
      generadoEn: new Date().toISOString(),
      pantalla,
      comprobaciones: [],
      aprobadas: 0,
      fallidas: 0,
      noAplicables: 0,
      cumplimiento: 0,
    };
  }
}

/**
 * Escapa un identificador para usarlo dentro de un selector CSS.
 * `CSS.escape` no existe en jsdom, así que se implementa lo mínimo necesario.
 */
function CSS_escape(valor: string): string {
  return valor.replace(/["\\]/g, '\\$&');
}
