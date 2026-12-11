#!/bin/sh
# Ejecuta la suite unitaria varias veces seguidas y resume el resultado.
#
# Una prueba que falla una vez de cada diez es peor que una que falla siempre:
# erosiona la confianza en la suite y empuja al equipo a ignorar los rojos.
# Este script existe para detectar esa clase de fallo antes de dar por buena
# una entrega.
#
#   sh scripts/estabilidad.sh [corridas]
VECES=${1:-10}
FALLOS=0

for i in $(seq 1 "$VECES"); do
  SALIDA=$(npm run test:ci 2>&1)
  RESUMEN=$(printf '%s' "$SALIDA" | sed 's/\x1b\[[0-9;]*m//g' | grep -E "^ *Tests +" | tail -1)
  ERRORES=$(printf '%s' "$SALIDA" | sed 's/\x1b\[[0-9;]*m//g' | grep -E "^ *Errors +" | tail -1)
  echo "corrida $i: $RESUMEN $ERRORES"
  if printf '%s' "$RESUMEN" | grep -q "failed" || [ -n "$ERRORES" ]; then
    FALLOS=$((FALLOS + 1))
    printf '%s' "$SALIDA" | sed 's/\x1b\[[0-9;]*m//g' | grep -E "^ *FAIL " | sort -u
  fi
done

echo "---"
echo "corridas: $VECES | corridas con fallos: $FALLOS"
[ "$FALLOS" -eq 0 ]
