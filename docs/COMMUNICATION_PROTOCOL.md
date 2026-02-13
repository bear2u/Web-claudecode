# Claude & Codex 통신 프로토콜 문서

> Vibe Companion이 Claude Code CLI와 Codex CLI와 통신하는 방식을 정리한 문서입니다.

---

## 목차

1. [개요](#1-개요)
2. [아키텍처](#2-아키텍처)
3. [Claude Code 통신](#3-claude-code-통신)
4. [Codex 통신](#4-codex-통신)
5. [브라우저 프로토콜](#5-브라우저-프로토콜)
6. [메시지 흐름](#6-메시지-흐름)

---

## 1. 개요

Vibe Companion은 두 가지 백엔드(Claude Code, Codex)를 지원하며, 각각 서로 다른 프로토콜로 통신합니다:

| 백엔드 | 전송 방식 | 프로토콜 | 연결 방향 |
|--------|----------|----------|-----------|
| **Claude Code** | WebSocket | NDJSON | CLI → 서버 (연결 후 서버가 대기) |
| **Codex** | stdin/stdout | JSON-RPC | 서버가 프로세스 spawn, 양방향 파이프 |

브라우저는 두 백엔드에 대해 **동일한 메시지 형식**을 사용합니다. 서버의 `WsBridge`와 `CodexAdapter`가 프로토콜 변환을 담당합니다.

---

## 2. 아키텍처

```
┌─────────────────────────────────────────────────────────────────────────────────┐
│                              Browser (React)                                     │
│  ┌─────────────────────────────────────────────────────────────────────────┐   │
│  │  WebSocket (JSON) → ws://host/ws/browser/:sessionId                       │   │
│  │  • user_message, permission_response, interrupt, set_model, set_permission_mode │
│  │  • session_init, assistant, result, permission_request, stream_event, ... │   │
│  └─────────────────────────────────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────────────────────────────┘
                                          │
                                          │ WebSocket (JSON)
                                          ▼
┌─────────────────────────────────────────────────────────────────────────────────┐
│                        Hono Server (Bun) - Port 3456                            │
│  ┌─────────────────────────────────────────────────────────────────────────┐   │
│  │  WsBridge (ws-bridge.ts)                                                 │   │
│  │  • sessions: Map<sessionId, { cliSocket | codexAdapter, browserSockets }> │   │
│  │  • 브라우저 ↔ CLI/Codex 양방향 메시지 라우팅                                │   │
│  └─────────────────────────────────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────────────────────────────┘
          │                                              │
          │ WebSocket (NDJSON)                            │ stdin/stdout (JSON-RPC)
          │ ws://host/ws/cli/:sessionId                  │
          ▼                                              ▼
┌─────────────────────────────┐            ┌─────────────────────────────────────┐
│  Claude Code CLI             │            │  Codex (codex app-server)            │
│  • --sdk-url ws://...        │            │  • Bun.spawn [codex, app-server]    │
│  • --print -p ""             │            │  • -c tools.webSearch=true/false    │
│  • --output-format stream-json│            │  • CodexAdapter가 JSON-RPC 변환    │
│  • --input-format stream-json│            │                                      │
└─────────────────────────────┘            └─────────────────────────────────────┘
```

### 세션 생성 흐름

1. **REST API** `POST /api/sessions/create` → `CliLauncher.launch()` 호출
2. **Claude**: `claude --sdk-url ws://localhost:3456/ws/cli/SESSION_ID ...` 프로세스 spawn
3. **Codex**: `codex app-server -c tools.webSearch=...` 프로세스 spawn
4. **Claude**: CLI가 WebSocket으로 서버에 연결 (클라이언트 역할)
5. **Codex**: 서버가 stdin/stdout으로 JSON-RPC 통신 (CodexAdapter가 브릿지)

---

## 3. Claude Code 통신

### 3.1 연결 설정

- **엔드포인트**: `ws://localhost:3456/ws/cli/:sessionId`
- **방향**: CLI가 서버에 **연결** (CLI = WebSocket 클라이언트)
- **프로토콜**: NDJSON (newline-delimited JSON). 한 줄에 하나의 JSON 객체.

### 3.2 실행 명령

```bash
claude --sdk-url ws://localhost:3456/ws/cli/SESSION_ID \
       --print \
       --output-format stream-json \
       --input-format stream-json \
       --verbose \
       --model claude-sonnet-4-5-20250929 \
       --permission-mode bypassPermissions \
       -p ""
```

### 3.3 메시지 타입 (CLI → 서버)

| type | 설명 |
|------|------|
| `system` (subtype: `init`) | 초기화 완료. session_id, model, tools, cwd 등 |
| `system` (subtype: `status`) | 상태 변경 (compacting 등) |
| `assistant` | LLM 응답 (content: text, tool_use, thinking 블록) |
| `stream_event` | 토큰 스트리밍 (--verbose 시) |
| `result` | 턴 완료 (success/error, cost, duration) |
| `control_request` | `can_use_tool` 등 권한 요청 |
| `tool_progress` | 도구 실행 중 하트비트 |
| `tool_use_summary` | 도구 실행 결과 요약 |
| `keep_alive` | 연결 유지 |

### 3.4 메시지 타입 (서버 → CLI)

| type | 설명 |
|------|------|
| `user` | 사용자 메시지 (프롬프트) |
| `control_response` | `can_use_tool` 허용/거부 응답 |
| `control_request` | `interrupt`, `set_model`, `set_permission_mode` 등 |
| `keep_alive` | 연결 유지 |

### 3.5 주요 메시지 예시

**사용자 메시지 전송 (서버 → CLI)**
```json
{
  "type": "user",
  "message": { "role": "user", "content": "What files are in this project?" },
  "parent_tool_use_id": null,
  "session_id": "abc-123"
}
```

**권한 요청 (CLI → 서버)**
```json
{
  "type": "control_request",
  "request_id": "req-uuid",
  "request": {
    "subtype": "can_use_tool",
    "tool_name": "Bash",
    "input": { "command": "ls -la" },
    "tool_use_id": "tu-123"
  }
}
```

**권한 응답 (서버 → CLI)**
```json
{
  "type": "control_response",
  "response": {
    "subtype": "success",
    "request_id": "req-uuid",
    "response": {
      "behavior": "allow",
      "updatedInput": { "command": "ls -la" }
    }
  }
}
```

자세한 프로토콜은 [WEBSOCKET_PROTOCOL_REVERSED.md](../WEBSOCKET_PROTOCOL_REVERSED.md) 참조.

---

## 4. Codex 통신

### 4.1 연결 설정

- **전송 방식**: stdin/stdout (파이프)
- **프로토콜**: JSON-RPC 2.0 (한 줄에 하나의 JSON 객체, `\n` 구분)
- **실행**: `codex app-server -c tools.webSearch=true|false`

### 4.2 연결 흐름

```
서버                           Codex 프로세스
  │                                    │
  │  initialize (request)              │
  │──────────────────────────────────>│
  │  { id: 1, result: {...} }          │
  │<──────────────────────────────────│
  │                                    │
  │  initialized (notification)        │
  │──────────────────────────────────>│
  │                                    │
  │  thread/start (request)            │
  │──────────────────────────────────>│
  │  { id: 2, result: { thread: {...} }}│
  │<──────────────────────────────────│
  │                                    │
  │  item/started, item/completed ...  │
  │<──────────────────────────────────│  (notification)
```

### 4.3 JSON-RPC 메서드 (서버 → Codex)

| 메서드 | 타입 | 설명 |
|--------|------|------|
| `initialize` | request | 클라이언트 정보, capabilities |
| `initialized` | notification | 초기화 완료 알림 |
| `thread/start` | request | 새 스레드 시작 |
| `thread/resume` | request | 기존 스레드 재개 |
| `turn/start` | request | 새 턴 시작 (사용자 메시지) |

### 4.4 JSON-RPC 메서드 (Codex → 서버)

| 메서드 | 타입 | 설명 |
|--------|------|------|
| `item/started` | notification | 항목 시작 (agentMessage, commandExecution, fileChange 등) |
| `item/completed` | notification | 항목 완료 |
| `item/tool/call` | request | 동적 도구 호출 (권한 필요) |
| `rollout/started` | notification | 롤아웃 시작 |
| `rollout/completed` | notification | 롤아웃 완료 |
| `account/rateLimits/updated` | notification | 사용량 제한 업데이트 |

### 4.5 Codex 항목 타입

| type | 설명 |
|------|------|
| `agentMessage` | LLM 텍스트 응답 |
| `commandExecution` | Bash/쉘 명령 실행 |
| `fileChange` | Edit, Write 등 파일 변경 |
| `mcpToolCall` | MCP 도구 호출 |
| `webSearch` | 웹 검색 |
| `reasoning` | 추론/사고 블록 |
| `contextCompaction` | 컨텍스트 압축 |

### 4.6 CodexAdapter 역할

`CodexAdapter`는 Codex의 JSON-RPC 프로토콜을 브라우저용 `BrowserIncomingMessage` / `BrowserOutgoingMessage`로 변환합니다:

- `item/started` (agentMessage) → `stream_event` 또는 `assistant` (텍스트 블록)
- `item/started` (commandExecution) → `tool_use` (Bash)
- `item/started` (fileChange) → `tool_use` (Edit/Write)
- `item/started` (reasoning) → `thinking` 블록
- `rollout/completed` → `result`
- `item/tool/call` (request) → `permission_request` → 브라우저 확인 → 응답

---

## 5. 브라우저 프로토콜

### 5.1 연결

- **엔드포인트**: `ws://localhost:3456/ws/browser/:sessionId`
- **형식**: JSON (한 메시지당 하나의 JSON 객체)

### 5.2 브라우저 → 서버 (BrowserOutgoingMessage)

| type | 설명 |
|------|------|
| `user_message` | 사용자 메시지 전송. content, images(선택) |
| `permission_response` | 권한 응답. request_id, behavior(allow/deny), updated_input |
| `interrupt` | 실행 중단 |
| `set_model` | 모델 변경 (Claude만 지원) |
| `set_permission_mode` | 권한 모드 변경 (Claude만 지원) |

### 5.3 서버 → 브라우저 (BrowserIncomingMessage)

| type | 설명 |
|------|------|
| `session_init` | 세션 초기화. session_id, model, cwd, backend_type 등 |
| `session_update` | 세션 상태 업데이트 |
| `assistant` | LLM 응답 (content 블록: text, tool_use, thinking) |
| `stream_event` | 스트리밍 이벤트 (Claude --verbose 시) |
| `result` | 턴 완료. cost, duration, is_error 등 |
| `permission_request` | 도구 사용 권한 요청 |
| `permission_cancelled` | 권한 요청 취소 |
| `tool_progress` | 도구 실행 중 하트비트 |
| `tool_use_summary` | 도구 실행 요약 |
| `status_change` | compacting 상태 등 |
| `cli_connected` | CLI 연결됨 |
| `cli_disconnected` | CLI 연결 끊김 |
| `message_history` | 재연결 시 이전 메시지 복원 |
| `session_name_update` | 세션 이름 변경 |

### 5.4 통합 포인트

브라우저는 `backend_type`(claude/codex)만으로 구분하며, 메시지 형식은 동일합니다. 서버가 `WsBridge`를 통해:

- **Claude**: CLI WebSocket NDJSON ↔ 브라우저 JSON 변환
- **Codex**: CodexAdapter가 JSON-RPC ↔ 브라우저 JSON 변환

---

## 6. 메시지 흐름

### 6.1 Claude: 사용자 메시지 → 응답

```
Browser                WsBridge              Claude CLI
   │                      │                      │
   │ user_message         │                      │
   │─────────────────────>│                      │
   │                      │ user (NDJSON)        │
   │                      │─────────────────────>│
   │                      │                      │
   │                      │ stream_event         │
   │                      │<─────────────────────│
   │ stream_event         │                      │
   │<─────────────────────│                      │
   │                      │ assistant            │
   │                      │<─────────────────────│
   │ assistant            │                      │
   │<─────────────────────│                      │
   │                      │ result               │
   │                      │<─────────────────────│
   │ result               │                      │
   │<─────────────────────│                      │
```

### 6.2 Claude: 권한 요청

```
Browser                WsBridge              Claude CLI
   │                      │                      │
   │                      │ control_request      │
   │                      │ (can_use_tool)       │
   │                      │<─────────────────────│
   │ permission_request   │                      │
   │<─────────────────────│                      │
   │                      │                      │
   │ permission_response  │                      │
   │ (allow/deny)          │                      │
   │─────────────────────>│                      │
   │                      │ control_response    │
   │                      │─────────────────────>│
```

### 6.3 Codex: 사용자 메시지 → 응답

```
Browser                WsBridge/CodexAdapter    Codex (stdio)
   │                            │                      │
   │ user_message               │                      │
   │───────────────────────────>│                      │
   │                            │ turn/start           │
   │                            │─────────────────────>│
   │                            │                      │
   │                            │ item/started         │
   │                            │ (agentMessage)       │
   │                            │<─────────────────────│
   │ stream_event / assistant    │                      │
   │<───────────────────────────│                      │
   │                            │ item/started         │
   │                            │ (commandExecution)   │
   │                            │<─────────────────────│
   │ assistant (tool_use)        │                      │
   │<───────────────────────────│                      │
   │                            │ rollout/completed    │
   │                            │<─────────────────────│
   │ result                     │                      │
   │<───────────────────────────│                      │
```

### 6.4 세션 재개 (--resume)

**Claude**: `claude --sdk-url ... --resume <cli_session_id> -p ""`  
- CLI 내부 session_id를 `~/.claude/projects/`에 저장한 JSONL에서 재로드
- `WsBridge.onCLISessionIdReceived` → `CliLauncher.setCLISessionId`로 session_id 저장

**Codex**: `thread/resume` with `threadId`  
- `cli-launcher.ts`의 `info.cliSessionId`에 Codex thread ID 저장

---

## 7. 관련 파일

| 파일 | 역할 |
|------|------|
| `web/server/index.ts` | WebSocket 업그레이드, 라우팅 |
| `web/server/ws-bridge.ts` | CLI ↔ 브라우저 메시지 브릿지 |
| `web/server/codex-adapter.ts` | Codex JSON-RPC ↔ 브라우저 프로토콜 변환 |
| `web/server/cli-launcher.ts` | Claude/Codex 프로세스 spawn |
| `web/server/session-types.ts` | CLIMessage, BrowserIncomingMessage, BrowserOutgoingMessage 타입 |
| `web/src/ws.ts` | 브라우저 WebSocket 클라이언트 |
| `web/src/store.ts` | Zustand 상태 (메시지, 스트리밍, 권한 등) |

---

## 8. 참고 문서

- [WEBSOCKET_PROTOCOL_REVERSED.md](../WEBSOCKET_PROTOCOL_REVERSED.md) — Claude Code WebSocket 프로토콜 상세
- [CLAUDE.md](../CLAUDE.md) — 프로젝트 설정 및 개발 가이드
