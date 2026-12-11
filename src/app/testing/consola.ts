type MetodoConsola = 'debug' | 'info' | 'warn' | 'error' | 'log';

const METODOS: MetodoConsola[] = ['debug', 'info', 'warn', 'error', 'log'];

/**
 * Silencia la consola durante una prueba y devuelve la función que la
 * restaura.
 *
 * Se hace guardando y reponiendo las funciones originales en lugar de usar
 * `vi.spyOn` + `vi.restoreAllMocks()`. El motivo es concreto: la suite de
 * Angular compila todos los archivos de prueba en un mismo contexto, y
 * `vi.restoreAllMocks()` alcanza también a los dobles declarados con
 * `vi.mock` en otros archivos, que quedan sin implementación. El resultado son
 * fallos intermitentes que dependen del orden de ejecución, el peor tipo de
 * prueba: la que a veces pasa.
 */
export function silenciarConsola(): () => void {
  const originales = {} as Record<MetodoConsola, (...args: unknown[]) => void>;

  for (const metodo of METODOS) {
    originales[metodo] = console[metodo] as (...args: unknown[]) => void;
    console[metodo] = () => undefined;
  }

  return () => {
    for (const metodo of METODOS) {
      console[metodo] = originales[metodo];
    }
  };
}
