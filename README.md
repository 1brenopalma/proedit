# ProEdit

Editor de vídeo automático para influenciadores. **Corta pausas de fala, gera legendas e adiciona zooms dinâmicos** em cada take, com interface web para ajustes manuais finos.

## O que ele faz automaticamente

- **Detecta pausas de fala** com `silero-vad` e corta tudo entre as falas (cada take vira um segmento editável)
- **Transcreve com timestamps por palavra** usando `faster-whisper` (large-v3 na GPU)
- **Identifica muletas** ("é", "tipo", "hum"...) e marca em vermelho — clique pra desativar takes que são só muleta
- **Detecta o rosto** com `mediapipe` em cada take e cria keyframes de zoom (pulse com ease-in/ease-out) apontados pro rosto
- **Gera legendas estilo TikTok** (caixa preta, fonte grossa, ~38 chars/linha) já cortadas em frases curtas
- **Reframa** automaticamente pra 16:9 / 9:16 / 1:1 mantendo o rosto centralizado

## Interface manual

- **Timeline** com waveform + 4 tracks: segmentos (clica pra desligar/ligar, arrasta as bordas pra trim), legendas, keyframes de zoom, ruler
- **Preview** com modo "pular pausas" (simula o resultado), overlay de legenda atual e caixa de zoom
- **Painel de legendas**: edita texto, ajusta timing, deleta, regenera fillers
- **Painel de zoom**: edita keyframes (scale, cx, cy), regenera com parâmetros customizados (base/pulse/ease-in)
- **Painel de export**: aspecto, resolução, FPS, estilo de legenda, CRF, preset

## Requisitos

- Windows / Linux / macOS
- Python 3.12 (recomendado) ou 3.10+
- Node.js 20+
- GPU NVIDIA (opcional mas recomendado pro Whisper). Sem GPU, o Whisper roda em CPU `int8` (mais lento)
- **ffmpeg não precisa estar instalado** — usamos `imageio-ffmpeg` que baixa um binário portátil

### CUDA (opcional, recomendado)
Para GPU NVIDIA, instale CUDA 12.1 + cuDNN 9 (ou use o build do PyTorch que vem com CUDA — o `setup.bat` já faz isso). Se faltar cuDNN, o `faster-whisper` cai pra CPU automaticamente.

## Setup

### Windows (rápido)
```bat
scripts\setup.bat
```

### Manual (qualquer SO)
```bash
python -m venv .venv
# Linux/macOS:
source .venv/bin/activate
# Windows:
.venv\Scripts\activate

# PyTorch com CUDA 12.1 (RTX 3080 Ti, etc.)
pip install torch torchaudio --index-url https://download.pytorch.org/whl/cu121
# Ou para CPU only:
# pip install torch torchaudio --index-url https://download.pytorch.org/whl/cpu

pip install -r backend/requirements.txt

cd frontend
npm install
```

## Rodar

### Windows
```bat
scripts\start.bat
```
Abrirá dois terminais — backend em http://127.0.0.1:8000 e frontend em http://127.0.0.1:5173.

### Manual
Terminal 1 (backend):
```bash
source .venv/bin/activate    # ou .venv\Scripts\activate
cd backend
python main.py
```
Terminal 2 (frontend):
```bash
cd frontend
npm run dev
```
Abra http://127.0.0.1:5173.

## Build pra produção (single port)
```bash
cd frontend && npm run build
```
A API serve `frontend/dist` em `/` automaticamente — então com só o backend rodando você acessa tudo em http://127.0.0.1:8000.

## Variáveis de ambiente
- `PROEDIT_DATA` — diretório de dados (default: `backend/data`)
- `PROEDIT_WHISPER_MODEL` — `tiny | base | small | medium | large-v3` (default: `large-v3`)
- `PROEDIT_WHISPER_DEVICE` — `cuda | cpu` (default: `cuda`)
- `PROEDIT_WHISPER_COMPUTE` — `float16 | int8_float16 | int8` (default: `float16`)
- `PROEDIT_WHISPER_LANG` — código ISO ex. `pt`, `en` (default: autodetect)

## Fluxo típico

1. **Upload** do vídeo na home → análise dispara automaticamente (~1-3 min em GPU pra um vídeo de 5 min)
2. Editor abre com **takes detectados, legendas e zooms preenchidos**
3. **Revise na timeline**: clique em takes ruins pra desligar, arraste handles pra ajustar
4. **Edite legendas** se necessário (texto, timing)
5. **Clique "Desativar takes que são só muletas"** pra limpar
6. **Ajuste zoom** se quiser (mais sutil/agressivo, mudar centro)
7. **Escolha aspecto** (9:16 pra Reels) → **Exportar**
8. **Download** do MP4 final

## Estrutura

```
backend/
  main.py
  proedit/
    api.py            # FastAPI endpoints + WebSocket
    models.py         # Project, Segment, Caption, ZoomKeyframe (pydantic)
    projects.py       # JSON-on-disk store
    jobs.py           # ThreadPool + WS fan-out
    config.py
    ffmpeg_path.py    # imageio-ffmpeg helper
    pipeline/
      probe.py        # metadados via ffmpeg stderr
      audio.py        # extract WAV, waveform peaks
      vad.py          # silero-vad → speech regions
      transcribe.py   # faster-whisper word-level
      faces.py        # mediapipe face track + zoom keyframes
      segments.py     # speech regions → segments + captions
      subtitles.py    # ASS writer + remap to output time
      analyze.py      # pipeline orquestrador
      render.py       # ffmpeg concat + zoom (crop expr) + ASS burn-in
frontend/
  src/
    App.tsx
    api.ts            # cliente REST + WS
    components/
      Home.tsx        # upload + lista
      Editor.tsx      # layout principal
      Preview.tsx     # vídeo + skip-pauses + overlays
      Timeline.tsx    # waveform + segments + captions + zoom keyframes
      SubtitleEditor.tsx
      ZoomEditor.tsx
      ExportPanel.tsx
```

## Notas técnicas

- O **render** usa duas passadas: primeiro um concat demuxer + reencode rápido (intermediário), depois uma passada com `crop` driven por expressões `if(between(t, ...))` com smoothstep entre keyframes, scale pra resolução de saída e `subtitles=` pra queimar o ASS. Isso evita os problemas de keyframe-alignment do stream copy.
- Os **zoom keyframes são em tempo de origem**; antes do render eles são remapeados pra tempo de saída e duplicados nas bordas dos segmentos pra evitar interpolação cruzando cortes.
- A **detecção de pausas é configurável** (threshold mínimo + padding ao redor da fala) — reanalisar é barato (audio já está no cache).
- O modelo `large-v3` consome ~5-6 GB de VRAM em float16. Pra vídeos longos, considere `medium` (`PROEDIT_WHISPER_MODEL=medium`).

## Roadmap (ideias futuras)

- B-roll automático via ranking das frases mais "punchy"
- Templates de legenda animada (palavra por palavra estilo karaokê)
- Multi-câmera (best-of cuts entre takes alternativos)
- Detecção de pico de risada/áudio para sound effects
- Cloud render via fila + workers
