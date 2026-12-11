import { TestBed } from '@angular/core/testing';

import { CifradoService } from './cifrado.service';

/**
 * Pruebas de las primitivas criptográficas.
 *
 * Se ejecutan contra la implementación real de Web Crypto (la de Node, que es
 * la misma especificación del WebView), no contra un doble: una prueba de
 * cifrado que simula el cifrado no comprueba nada. Son las pruebas más lentas
 * de la suite precisamente porque PBKDF2 está configurado para ser lento, que
 * es el punto.
 */
describe('CifradoService (criptografía)', () => {
  let servicio: CifradoService;

  beforeEach(() => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({});
    servicio = TestBed.inject(CifradoService);
  });

  it('reporta que la plataforma de pruebas expone Web Crypto', () => {
    expect(servicio.disponible()).toBe(true);
  });

  describe('derivación de contraseñas', () => {
    it('nunca devuelve la contraseña, sino su hash con salt e iteraciones', async () => {
      const derivada = await servicio.derivarContrasena('Cordillera2026');

      expect(derivada.algoritmo).toBe('PBKDF2-SHA256');
      expect(derivada.iteraciones).toBe(CifradoService.ITERACIONES);
      expect(derivada.hash).not.toContain('Cordillera');
      expect(derivada.salt.length).toBeGreaterThan(0);
    });

    it('usa el mínimo de iteraciones que recomienda OWASP', () => {
      expect(CifradoService.ITERACIONES).toBeGreaterThanOrEqual(210_000);
    });

    it('produce hashes distintos para la misma contraseña (salt aleatorio)', async () => {
      const primera = await servicio.derivarContrasena('Cordillera2026');
      const segunda = await servicio.derivarContrasena('Cordillera2026');

      expect(primera.salt).not.toBe(segunda.salt);
      expect(primera.hash).not.toBe(segunda.hash);
    });

    it('reproduce el mismo hash cuando se reutiliza el salt', async () => {
      const original = await servicio.derivarContrasena('Cordillera2026');
      const repetida = await servicio.derivarContrasena('Cordillera2026', original.salt);

      expect(repetida.hash).toBe(original.hash);
    });

    it('acepta la contraseña correcta', async () => {
      const derivada = await servicio.derivarContrasena('Cordillera2026');

      expect(await servicio.verificarContrasena('Cordillera2026', derivada)).toBe(true);
    });

    it('rechaza una contraseña incorrecta, aunque difiera en un carácter', async () => {
      const derivada = await servicio.derivarContrasena('Cordillera2026');

      expect(await servicio.verificarContrasena('Cordillera2027', derivada)).toBe(false);
      expect(await servicio.verificarContrasena('', derivada)).toBe(false);
    });
  });

  describe('cifrado de datos', () => {
    const CONTRASENA = 'Cordillera2026';

    it('devuelve un paquete que no contiene el texto original', async () => {
      const salt = servicio.nuevoSalt();
      const clave = await servicio.derivarClaveDeDatos(CONTRASENA, salt);

      const paquete = await servicio.cifrar('Comprar pan en la esquina', clave);

      expect(paquete.algoritmo).toBe('AES-GCM-256');
      expect(paquete.datos).not.toContain('Comprar');
      expect(JSON.stringify(paquete)).not.toContain('pan');
    });

    it('recupera el texto exacto al descifrar con la misma clave', async () => {
      const salt = servicio.nuevoSalt();
      const clave = await servicio.derivarClaveDeDatos(CONTRASENA, salt);
      const original = JSON.stringify({ titulo: 'Tarea', latitud: -33.44 });

      const paquete = await servicio.cifrar(original, clave);

      expect(await servicio.descifrar(paquete, clave)).toBe(original);
    });

    it('usa un vector de inicialización distinto en cada cifrado', async () => {
      const salt = servicio.nuevoSalt();
      const clave = await servicio.derivarClaveDeDatos(CONTRASENA, salt);

      const primera = await servicio.cifrar('mismo texto', clave);
      const segunda = await servicio.cifrar('mismo texto', clave);

      expect(primera.iv).not.toBe(segunda.iv);
      expect(primera.datos).not.toBe(segunda.datos);
    });

    it('devuelve null si se intenta descifrar con otra clave', async () => {
      const claveCorrecta = await servicio.derivarClaveDeDatos(CONTRASENA, servicio.nuevoSalt());
      const claveAjena = await servicio.derivarClaveDeDatos('OtraClave2026', servicio.nuevoSalt());

      const paquete = await servicio.cifrar('dato reservado', claveCorrecta);

      expect(await servicio.descifrar(paquete, claveAjena)).toBeNull();
    });

    it('detecta que el contenido cifrado fue alterado', async () => {
      const clave = await servicio.derivarClaveDeDatos(CONTRASENA, servicio.nuevoSalt());
      const paquete = await servicio.cifrar('dato íntegro', clave);

      // Se altera un byte del texto cifrado, como haría quien manipula el
      // archivo del dispositivo. Se trabaja sobre los bytes y no sobre el
      // texto en base64: los últimos caracteres de una cadena con relleno
      // llevan bits que no se usan, así que cambiar una letra del final puede
      // decodificar exactamente los mismos bytes y dejar la prueba en verde
      // sin haber alterado nada.
      const crudo = Uint8Array.from(atob(paquete.datos), (letra) => letra.charCodeAt(0));
      crudo[0] ^= 0xff;
      const alterado = {
        ...paquete,
        datos: btoa(String.fromCharCode(...crudo)),
      };

      expect(await servicio.descifrar(alterado, clave)).toBeNull();
    });

    it('reconoce la forma de un paquete cifrado y descarta cualquier otra cosa', async () => {
      const clave = await servicio.derivarClaveDeDatos(CONTRASENA, servicio.nuevoSalt());
      const paquete = await servicio.cifrar('x', clave);

      expect(servicio.esPaqueteCifrado(paquete)).toBe(true);
      expect(servicio.esPaqueteCifrado(null)).toBe(false);
      expect(servicio.esPaqueteCifrado('texto')).toBe(false);
      expect(servicio.esPaqueteCifrado([{ titulo: 'Tarea en claro' }])).toBe(false);
      expect(servicio.esPaqueteCifrado({ algoritmo: 'AES-GCM-256' })).toBe(false);
    });
  });
});
