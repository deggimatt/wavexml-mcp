# WaveXML MCP Server (`wavexml-mcp`)

[![deggimatt/wavexml-mcp MCP server](https://glama.ai/mcp/servers/deggimatt/wavexml-mcp/badges/score.svg)](https://glama.ai/mcp/servers/deggimatt/wavexml-mcp)

Official open-source **stdio-to-HTTP MCP bridge** and tool reference for **WaveXML 2.0.6** — a local AI video editor, local Whisper transcriber, and multi-camera audio sync desktop app for **DaVinci Resolve**, **Adobe Premiere Pro**, and **Final Cut Pro**.

> **Repository scope:** This MIT-licensed repository contains the TypeScript stdio-to-HTTP MCP bridge, `Dockerfile`, public 50-tool schema catalog (`src/catalog.json`), `glama.json`, and documentation. The WaveXML desktop application binary itself (sync engine, Whisper runtime, UI, and exporters) is distributed separately at [wavexml-downloads/releases/latest](https://github.com/deggimatt/wavexml-downloads/releases/latest) and governed by the [WaveXML Terms](https://wavexml.com/terms).

## How It Works

WaveXML runs locally on your computer and exposes **50 MCP tools** over Streamable HTTP at `http://127.0.0.1:47390/mcp` while the desktop app is open.

`wavexml-mcp` wraps that local endpoint over **stdio** for any MCP client (Claude Desktop, Cursor, Windsurf, custom agents, or containerized introspection):

- **When WaveXML is running:** Lists live tools, prompts, and resources from the desktop app, tracks `Mcp-Session-Id`, sends explicit `Content-Length` headers (WaveXML rejects chunked HTTP encoding), and forwards every `tools/call` to your local app.
- **When WaveXML is not running:** Serves the bundled 50-tool schema catalog (`src/catalog.json`) and `edit` prompt for clean MCP introspection, and returns a helpful message directing the user to open WaveXML (`https://wavexml.com/ai`) if a tool is called.

## Quick Start (Build from Source)

Requires **Node.js 18+**.

```bash
git clone https://github.com/deggimatt/wavexml-mcp.git
cd wavexml-mcp
npm install
npm run build
npm start
```

Run tests and typechecking:

```bash
npm run typecheck
npm test
```

## MCP Client Configuration

### Stdio MCP Bridge (Claude Desktop, Cursor, Windsurf, etc.)

```json
{
  "mcpServers": {
    "wavexml": {
      "command": "node",
      "args": ["/absolute/path/to/wavexml-mcp/dist/index.js"]
    }
  }
}
```

### Direct Streamable HTTP (Recommended when using WaveXML directly)

If your MCP client supports Streamable HTTP directly, open WaveXML (or use the one-click **Claude Desktop** setup button inside the app) and point it at the local loopback endpoint:

```json
{
  "mcpServers": {
    "wavexml": {
      "type": "http",
      "url": "http://127.0.0.1:47390/mcp"
    }
  }
}
```

*(Some clients use `"url"` without `"type"`, or `"transport": "streamable-http"`; consult your client's MCP configuration format.)*

### Docker

Build and run the bridge container (useful for reproducible packaging and MCP introspection):

```bash
docker build -t wavexml-mcp .
docker run -i --rm wavexml-mcp
```

To reach a WaveXML desktop app running on the host machine from Docker on macOS/Windows:

```bash
docker run -i --rm \
  -e WAVEXML_MCP_URL=http://host.docker.internal:47390/mcp \
  wavexml-mcp
```

## Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `WAVEXML_MCP_URL` | `http://127.0.0.1:47390/mcp` | Local WaveXML Streamable HTTP MCP endpoint (`http://` or `https://`). |
| `WAVEXML_MCP_PROBE_TIMEOUT_MS` | `1500` | Timeout in milliseconds for session initialization, `tools/list`, `prompts/list`, `prompts/get`, and `resources/list` before falling back to the bundled catalog. |
| `WAVEXML_MCP_TIMEOUT_MS` | `600000` | Timeout in milliseconds for `tools/call` requests (supports long sync and Whisper jobs). |

> **Glama Metadata:** This repository includes [`glama.json`](./glama.json) and a root [`Dockerfile`](./Dockerfile) for discovery and introspection on the [Glama MCP directory](https://glama.ai/mcp/servers).

## Download & Platform Support (WaveXML 2.0.6 Free Beta)

- **macOS (Apple Silicon M1–M4 & Intel, macOS 14+):** Notarized `.dmg` installers
  - `WaveXML-2.0.6-apple-silicon.dmg`
  - `WaveXML-2.0.6-intel.dmg`
- **Windows (64-bit):** Installer and portable `.zip` (currently unsigned; Microsoft Defender SmartScreen may show a warning)
  - `WaveXML-2.0.6-windows-x64.exe`
  - `WaveXML-2.0.6-windows-x64.zip`
- **Not supported:** Linux and AAF are not supported.

Download the latest installers from [GitHub Releases](https://github.com/deggimatt/wavexml-downloads/releases/latest).

## Privacy

All heavy media processing stays on your computer:
- Raw video and audio files never leave your machine.
- Waveform audio sync, Whisper `large-v3-turbo` transcription, shot/camera measurement, and MP4/MOV export all run locally.
- Only the short transcript lines or small still-frame contact sheets explicitly requested by your AI assistant are sent to the model provider you choose.

## Built-in **Talk to your AI** Chat

WaveXML includes a built-in **Talk to your AI** chat panel supporting:
- **Claude Code**
- **Codex / ChatGPT**
- **Cursor**
- **Antigravity**
- **OpenCode** (includes free built-in models with no account or credit card required — see [Free AI with OpenCode](https://wavexml.com/blog/free-ai-with-opencode))

## Supported Inputs & Outputs

- **Timelines & interchange formats:** FCP7 XML, FCPXML 1.10 (`.fcpxml` / `.fcpxmld`), OTIO (preserving stereo audio and native clip `available_range` frame rates), and XMEML
- **Raw media:** Loose footage folders (with Timeline frame rate picker) and single video/audio files (`.mp4`, `.mov`, `.wav`, `.mp3`)
- **Captions & titles:** `.srt`, `.vtt`, and Final Cut / Resolve title clips (`.fcpxml`), plus importing Resolve `GetTranscription()` `.json`
- **Direct video export:** 1080p, 4K, and 9:16 `.mp4`/`.mov` with optional burned-in captions and zero watermarks
- **NLEs:** DaVinci Resolve, Adobe Premiere Pro, and Final Cut Pro (AAF is not supported)

## MCP Tool Reference (50 Tools)

All 50 tools exposed by WaveXML 2.0.6, grouped by workflow category.

### Sync & Timelines (10 tools)

| Tool | Required Params | Description |
| --- | --- | --- |
| `sync_timeline` | `path` | Syncs an exported DaVinci Resolve, Premiere Pro, or Final Cut Pro timeline (FCP7 XML, FCPXML, `.fcpxmld`, or OTIO) by sound without modifying the input. Reports synced/unsynced files and mixed-device tracks. |
| `sync_media` | — | Syncs loose camera and audio-recorder files (via `devices`, `folders`, or `files`) by sound and writes a synced OTIO timeline with one track per device. |
| `sync_status` | — | Checks progress or retrieves the result of a running `sync_timeline` or `sync_media` job (optional `job_id`, `wait_seconds`). |
| `cancel_sync` | — | Stops a running sync job without writing an output file (optional `job_id`). |
| `read_timeline` | `path` | Reads an FCP7 XML, FCPXML (`.fcpxml`/`.fcpxmld`), or OTIO timeline, reporting tracks, clips, exact timecode/second ranges, source in-points, missing files, and multicam cuts. |
| `clips_at_time` | `path`, `time` | Lists every clip under a given timeline timestamp along with each clip's `source_s` offset. |
| `get_sync_map` | `sync` | Lists each device's files on the synced clock (placement, real frame rate, resolution, timecode, channels, and alias track names). Summarizes large full-day shoots (>120 files). |
| `get_open_timeline` | — | Returns the timeline currently open in the WaveXML window, its `synced_path` (if synced), and open AI edit tabs (`edit_tabs`, `edit_on_screen`). |
| `order_by_clock` | — | Orders loose clips (e.g., b-roll) across cameras onto a shared real-time clock, optionally correcting camera clock offsets from a synced timeline and writing a timeline file. |
| `place_by_event` | `sync`, `device`, `event` | Adds a camera without usable audio (e.g., a drone) to a synced OTIO timeline by anchoring one shared visual event (`file_s` → `at`). Writes a new timeline. |

### Local Whisper Transcripts & Captions (6 tools)

| Tool | Required Params | Description |
| --- | --- | --- |
| `transcribe` | — | Runs local **Whisper `large-v3-turbo`** speech-to-text on this computer for a synced device span (up to 2 h) or loose files, returning line and word timestamps on the synced clock. Runs in the background (`job_status`). |
| `load_transcript` | `sync`, `file`, `of` | Loads user-supplied captions (`.srt`, `.vtt`, or Resolve `GetTranscription()` `.json`) onto the synced clock. |
| `get_transcript` | — | Returns transcript lines (and optional word-level start times with `words: true`) for a span or loose clip. |
| `find_in_transcript` | `text` | Searches transcripts (case- and accent-insensitive) and returns matching lines with exact word timestamps. |
| `find_fillers_and_retakes` | — | Scans word-level transcripts for filler words (`um`, `uh`, `you know`, `I mean`), stutters, long pauses, and restarted takes with exact timestamps and total removable seconds. |
| `export_captions` | `timeline`, `output_path` | Remaps word-level transcripts through an edit's cuts and exports synced `.srt`, `.vtt`, or Final Cut / Resolve title clips (`.fcpxml`) with 16:9 (42 chars/line) or 9:16 (20 chars/line) wrapping presets. |

### Visual & Audio Analysis (12 tools)

| Tool | Required Params | Description |
| --- | --- | --- |
| `prepare_footage` | `sync` | Inspects what is already measured or transcribed for a sync, queues missing camera measurements and best-mic transcription in the background, and returns a compact briefing. |
| `measure_cameras` | — | Measures camera motion, shake, focus, brightness, and subject movement locally once per file in the background (`job_status`). |
| `get_camera_report` | — | Returns per-camera labeled ranges (`steady`, `PAN`, `TILT`, `WHIP`, `PUSH IN`, `PULL OUT`, `FAST ZOOM`, `ROTATE`, `SHAKY`, `SOFT`, `DARK`, `PEOPLE MOVING`) with zoom % metrics (up to 30 min). |
| `get_camera_facts` | `sync`, `from`, `to` | Compact per-camera problem and clear-range summary for spans up to 120 s. |
| `get_frame_sheet` | — | Generates numbered contact sheets (up to 48 small, 4 large focus, or 64 strip frames) annotated with camera, time, camera-report tags, and saved answers. |
| `get_sound_levels` | `sync`, `from`, `to` | Reports loud stretches, silences, periodic levels, and optional speech pauses per device (up to 2 h). |
| `get_speakers` | `sync`, `mics`, `from`, `to` | Infers which mic is speaking when across 2+ microphones, including turns and speaking shares. |
| `find_dead_time` | `sync`, `mics`, `from`, `to` | Finds joint silences and mic handovers across all mics together, with surrounding transcript words and optional `best_mic_per_line` comparison (up to 2 h). |
| `get_beats` | `sync`, `device`, `from`, `to` | Detects tempo, bars, section changes, drops/climax/ending, loop/repeat points, and beat/bar timestamps in music (up to 15 min). |
| `get_reactions` | `sync`, `from`, `to` | Detects applause, cheering, and laughter across devices along with the transcript line just before each reaction (up to 2 h). |
| `check_sound_sync` | `sync`, `recorders`, `from`, `to` | Measures sample-accurate lag (GCC-PHAT) and drift between recorders and camera audio to report `sound_shift_ms` offsets (up to 2 h). |
| `study_film` | `file` | Analyzes a finished video file for cuts/dissolves/fades, shot lengths, pacing curve, beat alignment, music peaks, and camera moves (when measured). Runs in the background (`job_status`). |

### Editing & Export (7 tools)

| Tool | Required Params | Description |
| --- | --- | --- |
| `write_multicam_edit` | `sync`, `cuts` | Turns a synced timeline, angle map, and cut list into a switchable FCPXML multicam clip + timeline for DaVinci Resolve, using camera/recorder source media directly. |
| `write_timeline` | `output_path`, `clips` | Writes a b-roll, highlight, social, or custom shot-list edit as FCPXML, FCP7 XML, or OTIO with speed, framing/crop, `gain_db`, fades, `volume_points`, music `duck`, cross `dissolve`, and markers, plus automatic post-write review checks. |
| `check_edit` | — | Checks a multicam cut list, loose-clip list, or finished timeline for technical issues, frame facts, unchecked spots, camera-move cut flaws, and user style limits without modifying it. |
| `watch_edit` | `timeline` | Reviews a finished edit (FCPXML, OTIO, or FCP7 XML) as a viewer would — checking black gaps, flash frames, jump cuts, duplicates, speed/conform mismatches, dead air, mid-word cuts, echo, lip sync, and optional Resolve stills. Runs in the background (`job_status`). |
| `get_edit` | `path` | Retrieves the latest edit recipe and version history (distinguishing AI edits from user edits made inside WaveXML). |
| `compare_edits` | `ai_edit`, `user_edit` | Diffs a WaveXML-generated edit against a user-exported FCPXML to identify angle switches, trim changes, added/removed cuts, audio tweaks, and markers. |
| `study_edit` | `timeline` | Extracts pacing, shot lengths, camera shares, multicam audio habits, and through-edits from a user's own finished timeline to build their style profile. |

### Style Rules & Learning (10 tools)

| Tool | Required Params | Description |
| --- | --- | --- |
| `get_rules` | — | Returns global and per-kind editing rules, numeric settings, and learned profile information. |
| `save_rule` | `text` | Saves a lasting editing preference in the user's own words (with optional `area`, `kind`, `setting`, `examples`, and `source`). |
| `change_rule` | `id`, `action` | Edits, moves (to another edit `kind`), removes, or restores a saved rule by ID. |
| `set_setting` | `name` | Sets (or clears with `null`) a numeric limit used by WaveXML's edit checks. |
| `get_starter_packs` | — | Lists optional starter-pack editing habits by edit `kind`. |
| `load_starter_pack` | `id` | Copies a chosen starter pack into the user's rules once. |
| `set_profile_answers` | — | Records user-stated edit types (`edits`) and assistant role preferences (`ai_role`). |
| `save_answers` | `answers` | Stores frame verdicts (`ok`, `problem`, `best`) with notes on synced or loose-clip shots so future sheets and `check_edit` reuse them. |
| `get_answers` | — | Retrieves saved frame verdicts merged into ranges per camera or file. |
| `set_reference` | `sync`, `label` | Saves (or removes) a labeled reference crop (e.g., a key person) shown on subsequent frame sheets. |

### Jobs & Control (5 tools)

| Tool | Required Params | Description |
| --- | --- | --- |
| `get_guide` | — | Returns WaveXML's editing workflow guide (`topic: "start"` for the core recipe; omit `topic` to list available topics and tools). |
| `get_selection` | — | Returns the clips currently selected in WaveXML's timeline viewer with edit placement, file, source time, device, and recipe index. |
| `open_in_wavexml` | `path` | Opens a timeline inside the WaveXML desktop window so the user can inspect clips, waveforms, and unsynced items. |
| `job_status` | `job_id` | Polls progress or waits (up to `wait` 50 s) for background jobs such as `measure_cameras`, `transcribe`, `watch_edit`, or `study_film`. |
| `cancel_job` | `job_id` | Cancels any running background job by `job_id`. |

## Links & Guides

- [WaveXML Home](https://wavexml.com/)
- [WaveXML AI & MCP Overview](https://wavexml.com/ai)
- [Download WaveXML 2.0.6 (Latest Release)](https://github.com/deggimatt/wavexml-downloads/releases/latest)
- [Claude Video Editor](https://wavexml.com/claude-video-editor)
- [DaVinci Resolve AI Editor](https://wavexml.com/davinci-resolve-ai-editor)
- [Premiere Pro AI Editor](https://wavexml.com/premiere-pro-ai-editor)
- [Descript Alternative](https://wavexml.com/descript-alternative)
- [Eddie AI Alternative](https://wavexml.com/eddie-ai-alternative)
- [Local AI Video Editor](https://wavexml.com/local-ai-video-editor)
- [Free AI with OpenCode](https://wavexml.com/blog/free-ai-with-opencode)

## License

The open-source MCP bridge code and documentation in this repository are licensed under the [MIT License](./LICENSE). The WaveXML desktop application itself is distributed separately and governed by [https://wavexml.com/terms](https://wavexml.com/terms).
