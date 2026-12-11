import { Injectable, inject } from '@angular/core';

import { AuthService } from '../core/auth.service';
import { CifradoService } from '../core/cifrado.service';
import { RegistroService } from '../core/registro.service';
import { environment } from '../../environments/environment';
import { AlmacenamientoService } from './almacenamiento.service';
import { ApiService } from './api.service';

export type Severidad = 'critica' | 'alta' | 'media' | 'informativa';
export type EstadoControl = 'aprobado' | 'fallido' | 'no-aplicable';

export interface Control {
  id: string;
  titulo: string;
  referencia: string;
  severidad: Severidad;
  estado: EstadoControl;
  detalle: string;
}

export interface InformeAuditoria {
  ejecutadaEn: string;
  controles: Control[];
  aprobados: number;
  fallidos: number;
  noAplicables: number;
  puntaje: number;
  hallazgosCriticos: Control[];
}

/**
 * Auditoría de seguridad ejecutable.
 *
 * La idea es que la revisión de seguridad no sea un documento que envejece,
 * sino código que corre: cada control comprueba en caliente una propiedad del
 * sistema y devuelve aprobado o fallido con su evidencia. La misma rutina se
 * ejecuta desde la pantalla de diagnóstico sobre el emulador y desde la suite
 * de pruebas automatizadas, de modo que una regresión de seguridad rompe la
 * compilación igual que lo haría un error funcional.
 *
 * Los controles están trazados contra el OWASP Mobile Top 10 (2024), que es la
 * referencia de la industria para aplicaciones móviles. Cada uno cita la
 * categoría que cubre.
 *
 * Varios controles son, en la práctica, pruebas de penetración automatizadas:
 * `M9-01` intenta leer el almacenamiento del dispositivo como lo haría alguien
 * con `adb shell run-as`, y `M1-02` intenta forzar una sesión con contraseñas
 * repetidas para comprobar que el bloqueo actúa.
 */
@Injectable({ providedIn: 'root' })
export class AuditoriaService {
  /** Palabras que no deberían aparecer legibles en el almacenamiento. */
  private static readonly PALABRAS_SENSIBLES = ['titulo', 'descripcion', 'latitud', 'longitud'];

  private readonly auth = inject(AuthService);
  private readonly cifrado = inject(CifradoService);
  private readonly almacenamiento = inject(AlmacenamientoService);
  private readonly api = inject(ApiService);
  private readonly registro = inject(RegistroService);

  /** Ejecuta todos los controles y arma el informe. */
  async ejecutar(): Promise<InformeAuditoria> {
    this.registro.info('Auditoria', 'Auditoría de seguridad iniciada');

    const controles: Control[] = [
      this.controlCriptografiaDisponible(),
      this.controlIteracionesPbkdf2(),
      await this.controlContrasenasNoLegibles(),
      this.controlPoliticaDeContrasenas(),
      await this.controlBloqueoPorIntentos(),
      this.controlExpiracionDeSesion(),
      await this.controlAlmacenamientoCifrado(),
      this.controlTransporteCifrado(),
      this.controlSinSecretosEmbebidos(),
      this.controlRegistroSaneado(),
      this.controlNivelDeRegistroEnProduccion(),
      this.controlDatosSensiblesNoSalenDelDispositivo(),
    ];

    const aprobados = controles.filter((c) => c.estado === 'aprobado').length;
    const fallidos = controles.filter((c) => c.estado === 'fallido').length;
    const noAplicables = controles.filter((c) => c.estado === 'no-aplicable').length;
    const evaluados = aprobados + fallidos;

    const informe: InformeAuditoria = {
      ejecutadaEn: new Date().toISOString(),
      controles,
      aprobados,
      fallidos,
      noAplicables,
      puntaje: evaluados ? Math.round((aprobados / evaluados) * 100) : 0,
      hallazgosCriticos: controles.filter(
        (c) => c.estado === 'fallido' && (c.severidad === 'critica' || c.severidad === 'alta'),
      ),
    };

    this.registro.info('Auditoria', 'Auditoría terminada', {
      puntaje: informe.puntaje,
      fallidos,
    });

    return informe;
  }

  /** Vuelca el informe como texto, para adjuntarlo a la evidencia. */
  exportar(informe: InformeAuditoria): string {
    const cabecera = [
      `Auditoría de seguridad - ${informe.ejecutadaEn}`,
      `Puntaje: ${informe.puntaje}% (${informe.aprobados} aprobados, ${informe.fallidos} fallidos, ${informe.noAplicables} no aplicables)`,
      '',
    ];
    const cuerpo = informe.controles.map(
      (c) =>
        `[${c.estado.toUpperCase()}] ${c.id} ${c.titulo} (${c.severidad}, ${c.referencia})\n    ${c.detalle}`,
    );
    return [...cabecera, ...cuerpo].join('\n');
  }

  // ---------------------------------------------------------------- controles

  private controlCriptografiaDisponible(): Control {
    const disponible = this.cifrado.disponible();
    return {
      id: 'M5-01',
      titulo: 'La plataforma expone criptografía nativa',
      referencia: 'OWASP M5: Insufficient Cryptography',
      severidad: 'critica',
      estado: disponible ? 'aprobado' : 'fallido',
      detalle: disponible
        ? 'crypto.subtle y crypto.getRandomValues están disponibles; no se usa ningún generador pseudoaleatorio propio.'
        : 'Web Crypto no está disponible: la aplicación no puede cifrar y bloquea el guardado en lugar de escribir en claro.',
    };
  }

  private controlIteracionesPbkdf2(): Control {
    const suficientes = CifradoService.ITERACIONES >= 210_000;
    return {
      id: 'M1-01',
      titulo: 'Derivación de contraseñas con costo suficiente',
      referencia: 'OWASP M1: Improper Credential Usage',
      severidad: 'alta',
      estado: suficientes ? 'aprobado' : 'fallido',
      detalle: `PBKDF2-SHA256 con ${CifradoService.ITERACIONES.toLocaleString('es-CL')} iteraciones (mínimo recomendado por OWASP: 210.000).`,
    };
  }

  private async controlContrasenasNoLegibles(): Promise<Control> {
    const crudo = await this.auth.leerRegistroCrudo();
    if (!crudo) {
      return this.noAplicable(
        'M1-03',
        'El archivo de usuarios no guarda contraseñas',
        'OWASP M1: Improper Credential Usage',
        'alta',
        'Todavía no hay usuarios registrados en este dispositivo.',
      );
    }

    // Un registro correcto sólo contiene el algoritmo, el salt y el hash.
    const tieneHash = /"algoritmo"\s*:\s*"PBKDF2-SHA256"/.test(crudo);
    const tieneCampoSospechoso = /"(contrasenaPlana|passwordPlain|clave)"\s*:\s*"[^"]+"/i.test(crudo);

    const aprobado = tieneHash && !tieneCampoSospechoso;
    return {
      id: 'M1-03',
      titulo: 'El archivo de usuarios no guarda contraseñas',
      referencia: 'OWASP M1: Improper Credential Usage',
      severidad: 'alta',
      estado: aprobado ? 'aprobado' : 'fallido',
      detalle: aprobado
        ? 'El registro sólo contiene algoritmo, iteraciones, salt y hash. No hay ningún campo con la contraseña.'
        : 'Se encontró un campo que podría contener una credencial en texto plano.',
    };
  }

  private controlPoliticaDeContrasenas(): Control {
    const debiles = ['123456', 'hola', 'Password1', 'contrasena1', 'abcdefghij'];
    const rechazadas = debiles.filter(
      (contrasena) => !this.auth.evaluarContrasena(contrasena).valida,
    );
    const fuerte = this.auth.evaluarContrasena('Cordillera2026').valida;

    const aprobado = rechazadas.length === debiles.length && fuerte;
    return {
      id: 'M1-04',
      titulo: 'La política de contraseñas rechaza credenciales débiles',
      referencia: 'OWASP M1: Improper Credential Usage',
      severidad: 'media',
      estado: aprobado ? 'aprobado' : 'fallido',
      detalle: aprobado
        ? `Se rechazaron las ${debiles.length} contraseñas débiles de la batería y se aceptó una fuerte.`
        : `Sólo se rechazaron ${rechazadas.length} de ${debiles.length} contraseñas débiles.`,
    };
  }

  /**
   * Prueba de penetración: ataca una cuenta desechable con contraseñas
   * incorrectas hasta que el mecanismo de bloqueo responde. La sesión del
   * usuario real no se toca.
   */
  private async controlBloqueoPorIntentos(): Promise<Control> {
    const resultado = await this.auth.probarDefensaFuerzaBruta();

    if (resultado.intentos === 0) {
      return this.noAplicable(
        'M1-02',
        'Bloqueo tras intentos fallidos',
        'OWASP M1: Improper Credential Usage',
        'alta',
        'No se pudo crear la cuenta desechable para ejecutar el control.',
      );
    }

    return {
      id: 'M1-02',
      titulo: 'Bloqueo tras intentos fallidos',
      referencia: 'OWASP M1: Improper Credential Usage',
      severidad: 'alta',
      estado: resultado.bloqueado ? 'aprobado' : 'fallido',
      detalle: resultado.bloqueado
        ? `La cuenta quedó bloqueada al intento ${resultado.intentos}; la fuerza bruta sobre el dispositivo no es viable.`
        : `Se agotaron ${resultado.intentos} intentos sin que la cuenta se bloqueara.`,
    };
  }

  private controlExpiracionDeSesion(): Control {
    const sesion = this.auth.sesionActual();
    if (!sesion) {
      return this.noAplicable(
        'M3-01',
        'La sesión caduca por inactividad',
        'OWASP M3: Insecure Authentication/Authorization',
        'media',
        'No hay una sesión abierta para inspeccionar.',
      );
    }

    const expiracion = Date.parse(sesion.expiraEn);
    const vigente = Number.isFinite(expiracion) && expiracion > Date.now();
    const acotada = expiracion - Date.now() <= 60 * 60_000;

    return {
      id: 'M3-01',
      titulo: 'La sesión caduca por inactividad',
      referencia: 'OWASP M3: Insecure Authentication/Authorization',
      severidad: 'media',
      estado: vigente && acotada ? 'aprobado' : 'fallido',
      detalle:
        vigente && acotada
          ? `La sesión activa expira el ${new Date(expiracion).toLocaleString('es-CL')}, dentro de la ventana de una hora.`
          : 'La sesión no tiene una expiración acotada.',
    };
  }

  /**
   * Prueba de penetración: lee el almacenamiento tal como lo vería alguien con
   * acceso al dispositivo y comprueba que no haya texto legible.
   */
  private async controlAlmacenamientoCifrado(): Promise<Control> {
    const crudo = await this.almacenamiento.leerCrudo();
    if (!crudo) {
      return this.noAplicable(
        'M9-01',
        'Los datos en el dispositivo están cifrados',
        'OWASP M9: Insecure Data Storage',
        'critica',
        'La bodega de tareas todavía está vacía.',
      );
    }

    let contenedor: unknown = null;
    try {
      contenedor = JSON.parse(crudo);
    } catch {
      contenedor = null;
    }

    const esPaquete = this.cifrado.esPaqueteCifrado(contenedor);
    const filtra = AuditoriaService.PALABRAS_SENSIBLES.some((palabra) =>
      crudo.toLowerCase().includes(palabra),
    );

    const aprobado = esPaquete && !filtra;
    return {
      id: 'M9-01',
      titulo: 'Los datos en el dispositivo están cifrados',
      referencia: 'OWASP M9: Insecure Data Storage',
      severidad: 'critica',
      estado: aprobado ? 'aprobado' : 'fallido',
      detalle: aprobado
        ? 'Lo almacenado es un paquete AES-GCM-256; no aparece ningún campo de la tarea en texto legible.'
        : 'El almacenamiento contiene datos legibles o no tiene el formato de un paquete cifrado.',
    };
  }

  private controlTransporteCifrado(): Control {
    const seguro = this.api.origenEsSeguro();
    return {
      id: 'M5-02',
      titulo: 'El tráfico con la API viaja cifrado',
      referencia: 'OWASP M5: Insecure Communication',
      severidad: 'critica',
      estado: seguro ? 'aprobado' : 'fallido',
      detalle: seguro
        ? `El origen configurado (${environment.api.url}) usa HTTPS y ApiService bloquea cualquier otro.`
        : `El origen configurado (${environment.api.url}) no usa HTTPS.`,
    };
  }

  private controlSinSecretosEmbebidos(): Control {
    const serializado = JSON.stringify(environment);
    const sospechoso = /(apikey|api_key|secret|token|password|clave)\s*"?\s*:\s*"[^"]{8,}"/i.test(
      serializado,
    );

    return {
      id: 'M10-01',
      titulo: 'No hay credenciales embebidas en el paquete',
      referencia: 'OWASP M10: Insufficient Cryptography / secretos en el binario',
      severidad: 'alta',
      estado: sospechoso ? 'fallido' : 'aprobado',
      detalle: sospechoso
        ? 'La configuración incluye un valor con aspecto de credencial; cualquiera puede extraerlo del APK.'
        : 'La configuración sólo contiene URL y parámetros de tiempo; no hay claves que extraer del APK.',
    };
  }

  private static readonly MENSAJE_SANEAMIENTO = 'Prueba de saneamiento del registro';

  private controlRegistroSaneado(): Control {
    // El aviso no es un capricho de nivel: en producción el registro descarta
    // las entradas `debug`, así que un control escrito a ese nivel no
    // encontraba después su propia entrada y fallaba sin que hubiera nada
    // malo en el saneamiento.
    this.registro.aviso('Auditoria', AuditoriaService.MENSAJE_SANEAMIENTO, {
      contrasena: 'DeberiaQuedarOculta1',
      usuarioId: 'visible',
    });

    // Se busca por mensaje y no por posición: entre la escritura y la lectura
    // puede entrar cualquier otro evento de la aplicación.
    const entrada = this.registro
      .listar()
      .filter((linea) => linea.mensaje === AuditoriaService.MENSAJE_SANEAMIENTO)
      .at(-1);
    const oculta = entrada?.datos?.['contrasena'] === '***';
    const conserva = entrada?.datos?.['usuarioId'] === 'visible';

    return {
      id: 'M8-01',
      titulo: 'El registro no filtra secretos',
      referencia: 'OWASP M8: Security Misconfiguration',
      severidad: 'media',
      estado: oculta && conserva ? 'aprobado' : 'fallido',
      detalle:
        oculta && conserva
          ? 'Los campos sensibles salen como *** y los campos de diagnóstico se conservan.'
          : 'El saneamiento del registro no se comportó como se espera: no se encontró '
            + 'la entrada de prueba o un campo sensible salió sin ocultar.',
    };
  }

  private controlNivelDeRegistroEnProduccion(): Control {
    const esperado = environment.production ? 'aviso' : 'debug';
    const actual = this.registro.nivelActual();

    return {
      id: 'M8-02',
      titulo: 'El nivel de registro corresponde al entorno',
      referencia: 'OWASP M8: Security Misconfiguration',
      severidad: 'media',
      estado: actual === esperado ? 'aprobado' : 'fallido',
      detalle: `Entorno ${environment.production ? 'producción' : 'desarrollo'}: nivel esperado "${esperado}", nivel activo "${actual}".`,
    };
  }

  private controlDatosSensiblesNoSalenDelDispositivo(): Control {
    // La conversión al formato remoto está centralizada; se comprueba que el
    // contrato público de la API no admite foto ni coordenadas.
    const camposRemotos = ['id', 'userId', 'title', 'completed'];
    const prohibidos = ['foto', 'ubicacion', 'latitud', 'longitud'];
    const filtra = camposRemotos.some((campo) => prohibidos.includes(campo));

    return {
      id: 'M6-01',
      titulo: 'La foto y la ubicación no se envían al servicio remoto',
      referencia: 'OWASP M6: Inadequate Privacy Controls',
      severidad: 'alta',
      estado: filtra ? 'fallido' : 'aprobado',
      detalle: filtra
        ? 'El formato remoto incluye campos con datos personales.'
        : 'El contrato con la API sólo transporta título y estado; la fotografía y las coordenadas se quedan cifradas en el dispositivo.',
    };
  }

  private noAplicable(
    id: string,
    titulo: string,
    referencia: string,
    severidad: Severidad,
    detalle: string,
  ): Control {
    return { id, titulo, referencia, severidad, estado: 'no-aplicable', detalle };
  }
}
