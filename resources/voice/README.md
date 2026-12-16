# Oye Rinari: recursos de inferencia local

Artefactos del entrenador del propietario, copiados el 23 de septiembre de 2026; el entrenador no participa en la ejecución del producto. El paquete incluye los tres archivos y el worker verifica su SHA-256 antes de cargarlos.

| Archivo | SHA-256 | Procedencia |
| --- | --- | --- |
| oye_rinari_v2.onnx | bf57e351bc82f606c16238206b4a2f65918ed7ae54272820cc0942d745877647 | Clasificador personalizado del propietario |
| melspectrogram.onnx | ba2b0e0f8b7b875369a2c89cb13360ff53bac436f2895cced9f479fa65eb176f | openWakeWord |
| embedding_model.onnx | 70d164290c1d095d1d4ee149bc5e00543250a7316b59f31d056cff7bd3075c1f | Backbone de embeddings de voz de Google, versión ONNX de openWakeWord |

La implementación DSP TypeScript está adaptada de `AudioFeatures` de [openWakeWord](https://github.com/dscripka/openWakeWord), código Apache-2.0: véase `openWakeWord-LICENSE.txt`. El [backbone de Google](https://tfhub.dev/google/speech_embedding/1) está descrito por openWakeWord como Apache-2.0: véase `Google-Apache-2.0.txt`. No se distribuyen los clasificadores de frases preentrenados de openWakeWord, cuyo régimen de licencia es diferente. El clasificador «Oye Rinari» es el artefacto personalizado facilitado por el propietario; estas atribuciones no conceden derechos adicionales sobre sus datos de entrenamiento.

La fixture `electron/main/voice/fixtures/reference.json` contiene exclusivamente embeddings y puntuaciones derivados de ruido sintético determinista (LCG de 32 bits, semilla 1, multiplicador 1664525, incremento 1013904223; PCM16 = mitad alta menos 32768). No contiene grabaciones. Se compara cada uno de sus 32 bloques de 1280 muestras contra ONNX Runtime CPU local, con tolerancias de 0.0002 para embeddings y 0.00002 para puntuaciones.

Se omiten detecciones hasta disponer de 16 embeddings observados, en lugar de utilizar el relleno aleatorio inicial de la referencia. El umbral predeterminado es 0.995. La equivalencia numérica y las muestras del entrenador no acreditan una tasa de falsos positivos por hora; la evaluación prolongada con micrófono, altavoces y ruido sigue siendo una validación de producto independiente.

## Medir el detector sin micrófono

`scripts/check-wake.cjs` corre el worker empaquetado en un `utilityProcess`, como en la app, sobre una carpeta de WAV (mono, 16 kHz, 16 bits): `pos_…` es la frase, `neg_…` habla que nunca debe despertarlo y lo demás se informa sin juzgar. Da la puntuación más alta de cada archivo, cuántas frases oye cada nivel de sensibilidad y las falsas alarmas.

```
npx esbuild electron/main/voice/worker.ts --bundle --platform=node --format=cjs --external:electron --external:onnxruntime-node --outfile=release/evidence/wake-check/voice-worker.cjs
npx electron scripts/check-wake.cjs --worker release/evidence/wake-check/voice-worker.cjs --models resources/voice --samples <carpeta> --out release/evidence/wake-check/report.json
```

Medición del 16 de diciembre de 2026, con 81 frases sintetizadas por las voces de Windows en español (Sabina y Raúl, tres velocidades): el habla normal no pasa de 0,02 (cero falsas alarmas en 48 frases); «Oye Rinari» cae por encima de 0,9 o muy por debajo, sobre todo dicha rápido. Con 0,9 (nivel normal) oye 14 de 24; con 0,98, 8; con 0,995 (el umbral anterior), 3. «Rinari» solo, con una de las voces, llega a 0,99. La voz sintética no sustituye a la de una persona: la prueba con micrófono real queda para el dueño.

