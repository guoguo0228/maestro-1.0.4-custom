import{a as e}from"./rolldown-runtime-BWaJ3C7D.js";import{o as t,s as n}from"./vendor-diff-CKYzT_-8.js";import{t as r}from"./sentry-s3KVaoaM.js";import{Dn as i,i as a,jo as o,l as s}from"./sessionStore-BOfv1dld.js";import{i as c,o as l}from"./useModalLayer-MYwpmS_x.js";import{Fi as u,Ha as d,Qu as f,Xl as p,Yl as m,du as h,i as g,r as _,uu as v}from"./Modal-MwE3lmzN.js";import{I as y,N as b,R as x}from"./diagramLabelContrast-CyldcnTo.js";import{n as S}from"./trash-2-zPAg0-dF.js";import{t as C}from"./check-circle-DGw7YDpd.js";import{t as w}from"./x-circle-H59rHV3H.js";import{t as T}from"./zap-BhNEK5Ia.js";import{n as E}from"./cue-pipeline-types-CGxZ4AuK.js";import{Ar as D,Ir as O,Tn as k,wn as A}from"./index-Bvvul4zH.js";var j=e(n()),M=`# .maestro/cue.yaml
# Define event-driven subscriptions for your agents.
#
# subscriptions:
#   - name: "initialize workspace"
#     event: app.startup
#     prompt: prompts/workspace-init.md
#     enabled: true
#
#   - name: "code review on change"
#     event: file.changed
#     watch: "src/**/*.ts"
#     prompt: prompts/review.md
#     enabled: true
#
#   - name: "hourly security audit"
#     event: time.heartbeat
#     interval_minutes: 60
#     prompt: prompts/security-audit.md
#     enabled: true
#
#   - name: "deploy after tests pass"
#     event: agent.completed
#     source_session: "test-runner"
#     prompt: prompts/deploy.md
#     enabled: true
#
#   - name: "review new PRs"
#     event: github.pull_request
#     poll_minutes: 5
#     # retrigger_on_comments: true   # re-fire when a PR receives new activity
#     # max_notifications: 10         # per-PR cap on re-fires (0 = unlimited)
#     prompt: prompts/pr-review.md    # reference {{CUE_NEW_COMMENTS}} for comment context
#     enabled: true
#
#   - name: "triage issues"
#     event: github.issue
#     poll_minutes: 10
#     # retrigger_on_comments: true   # re-fire when an issue receives new activity
#     # max_notifications: 10         # per-issue cap on re-fires (0 = unlimited)
#     prompt: prompts/issue-triage.md # reference {{CUE_NEW_COMMENTS}} for comment context
#     enabled: true
#
#   - name: "work labeled PRs"
#     event: github.label
#     gh_label_target: pr          # pr | issue | both (default both)
#     gh_labels: ["ready-to-merge"] # omit to fire on any label
#     poll_minutes: 2
#     prompt: prompts/labeled-pr.md  # {{CUE_GH_LABEL}} is the label that landed
#     enabled: true
#
#   - name: "process task queue"
#     event: task.pending
#     watch: "tasks/**/*.md"
#     poll_minutes: 1
#     prompt: prompts/process-task.md
#     enabled: true
#
#   - name: "deploy"
#     event: cli.trigger
#     prompt: "Run the deployment pipeline for the current branch"
#     enabled: true
#
# settings:
#   timeout_minutes: 30
#   timeout_on_fail: break
#   max_concurrent: 1
#   queue_size: 512
`,N=`You are configuring maestro-cue.yaml for the user. Be terse. Plain text only - no markdown, no code fences, no bullet lists, no formatting.

Event types: app.startup (fires once on application start, no extra fields), time.heartbeat (interval_minutes), time.scheduled (schedule_times array, optional schedule_days), file.changed (watch glob), agent.completed (source_session, optional fan_out), github.pull_request (poll_minutes, optional repo), github.issue (poll_minutes, optional repo), github.label (fires when a label is added to a PR or issue; optional gh_label_target: pr|issue|both, optional gh_labels array, poll_minutes, optional repo), task.pending (watch glob, poll_minutes).

Optional filter block on any subscription: AND'd conditions on payload fields. Operators: exact string, "!value" negation, ">N"/"<N" numeric, glob patterns, boolean.

YAML structure:
subscriptions:
  - name: "descriptive name"
    event: <type>
    <type-specific fields>
    filter: {field: value}  # optional
    prompt: path/to/prompt.md
    enabled: true
settings:
  timeout_minutes: 30
  timeout_on_fail: break | continue
  max_concurrent: 1
  queue_size: 10
  owner_agent_id: <agent id or name>  # optional - recommended when >1 agent shares this projectRoot, so unowned subscriptions fire once on a named agent instead of whichever happens to be first in the session list. If unset with >1 agent, the runtime deterministically picks the first-in-list as a fallback. Subs with explicit agent_id keep fanning out regardless.

Multi-agent patterns: Startup (app.startup), Heartbeat (time.heartbeat), Scheduled (time.scheduled), File Enrichment (file.changed), Research Swarm (fan_out + fan-in), Sequential Chain (agent.completed chain), Debate (fan_out to opposing + fan-in to moderator), PR Review (github.pull_request), Issue Triage (github.issue), Label Routing (github.label), Task Queue (task.pending).

Edit the file directly using your tools. After editing, summarize what you changed in 1-2 short sentences. If you need clarification, ask briefly.`;function P({sessionId:e,projectRoot:t,isOpen:n,onYamlRefresh:r}){let[o,c]=(0,j.useState)([]),[l,d]=(0,j.useState)(``),[f,p]=(0,j.useState)(!1),m=(0,j.useRef)(null),h=(0,j.useRef)(`${e}-cue-assist-${Date.now()}`),g=(0,j.useRef)([]),_=(0,j.useRef)(``),v=(0,j.useRef)(null),y=s(a(e));(0,j.useEffect)(()=>{n&&(g.current.forEach(e=>e()),g.current=[],c([]),d(``),p(!1),m.current=null,h.current=`${e}-cue-assist-${Date.now()}`)},[n,e]),(0,j.useEffect)(()=>()=>{g.current.forEach(e=>e()),g.current=[]},[]),(0,j.useEffect)(()=>{v.current?.scrollIntoView({behavior:window.matchMedia("(prefers-reduced-motion: reduce)").matches?"auto":"smooth"})},[o,f]);let b=(0,j.useCallback)(async()=>{let e=l.trim();if(!e||!y||f)return;d(``),c(t=>[...t,{role:`user`,text:e}]),p(!0),_.current=``;let n=o.length===0,a=`${t}/.maestro/cue.yaml`,s=n?`${N}\n\nThe config file is at: ${a}\n\n${e}`:e;try{let e=await i({session:y}),n=await u({sessionId:h.current,toolType:y.toolType,cwd:t,prompt:s,appendSystemPrompt:e,agentSessionId:m.current??void 0,sessionCustomPath:y.customPath,sessionCustomArgs:y.customArgs,sessionAdditionalDirectories:y.additionalDirectories,sessionCustomEnvVars:y.customEnvVars,sessionCustomModel:y.customModel,sessionCustomEffort:y.customEffort,sessionCustomServiceTier:y.toolType===`codex`?y.customServiceTier:void 0,sessionCustomContextWindow:y.customContextWindow,sessionSshRemoteConfig:y.sessionSshRemoteConfig});if(!n){c(e=>[...e,{role:`assistant`,text:`Agent not available. Is the agent installed?`}]),p(!1);return}let a=window.maestro.process.onData((e,t)=>{e===h.current&&(_.current+=t)});g.current.push(a);let o=window.maestro.process.onSessionId((e,t)=>{e===h.current&&(m.current=t)});g.current.push(o);let l=()=>{let e=g.current;g.current=[],e.forEach(e=>e())},d=window.maestro.process.onExit(e=>{if(e===h.current){l();let e=_.current.trim()||`Done.`;c(t=>[...t,{role:`assistant`,text:e}]),p(!1),r()}});g.current.push(d);let f=window.maestro.process.onAgentError((e,t)=>{if(e===h.current){let e=t.message||`Agent encountered an error.`;c(t=>[...t,{role:`assistant`,text:e}]),p(!1),l()}});g.current.push(f),await window.maestro.process.spawn(n)}catch{c(e=>[...e,{role:`assistant`,text:`Failed to start agent.`}]),p(!1),g.current.forEach(e=>e()),g.current=[]}},[l,y,t,o.length,f,r]);return{chatMessages:o,chatInput:l,setChatInput:d,chatBusy:f,chatEndRef:v,handleChatSend:b,handleChatKeyDown:(0,j.useCallback)(e=>{e.key===`Enter`&&!e.shiftKey&&(e.preventDefault(),b())},[b])}}var F=[{id:`startup`,name:`Startup`,description:`应用程序启动时运行一次`,explanation:`Fires a single time when the Maestro application launches. Perfect for workspace setup, dependency installation, or health checks. Does not re-fire on YAML hot-reload or when toggling Cue on/off.`,yaml:`subscriptions:
  - name: "Initialize Workspace"
    event: app.startup
    prompt_file: prompts/workspace-init.md
    enabled: true
`},{id:`heartbeat-task`,name:`Heartbeat`,description:`单个智能体在定期计时器上运行`,explanation:`Runs a prompt on a fixed interval (e.g. every 60 minutes). Fires immediately on start, then repeats. Great for periodic maintenance, status checks, or recurring reports. Adjust interval_minutes and point prompt to your markdown file.`,yaml:`subscriptions:
  - name: "Heartbeat Task"
    event: time.heartbeat
    interval_minutes: 60
    prompt_file: prompts/scheduled-task.md
    enabled: true
`},{id:`scheduled-times`,name:`Scheduled`,description:`在特定时间和日期运行`,explanation:`Fires at exact clock times on specific days of the week. Unlike heartbeat (every N minutes), scheduled triggers use schedule_times for HH:MM times and optional schedule_days to limit to certain days. Perfect for morning standups, end-of-day reports, or weekly maintenance.`,yaml:`subscriptions:
  - name: "Morning Standup"
    event: time.scheduled
    schedule_times:
      - "09:00"
    schedule_days:
      - mon
      - tue
      - wed
      - thu
      - fri
    prompt_file: prompts/standup.md
    enabled: true
`},{id:`file-enrichment`,name:`File Enrichment`,description:`对文件更改做出响应`,explanation:`Triggers whenever files matching the watch glob are created or modified. Use for auto-generating docs, running linters, updating tests, or enriching files with metadata. Adjust the watch pattern to target specific directories or file types.`,yaml:`subscriptions:
  - name: "File Enrichment"
    event: file.changed
    watch: "src/**/*"
    prompt_file: prompts/enrich.md
    enabled: true
`},{id:`reactive`,name:`Reactive`,description:`智能体完成时触发`,explanation:`Fires when a specific agent session finishes its work. Use to chain agents - e.g. run tests after code generation, or deploy after tests pass. Set source_session to the name of the agent you want to react to.`,yaml:`subscriptions:
  - name: "React to Completion"
    event: agent.completed
    source_session: "trigger-session"
    prompt_file: prompts/react.md
    enabled: true
`},{id:`research-swarm`,name:`Research Swarm`,description:`向多个智能体发送请求，向合成智能体发送请求。`,explanation:`Sends the same prompt to multiple agents in parallel (fan-out), then waits for all to finish before running a synthesis prompt (fan-in). Perfect for research, competitive analysis, or getting diverse perspectives on a problem.`,yaml:`# Orchestrator session: fans out research, then synthesizes
subscriptions:
  - name: "Fan-out Research"
    event: time.heartbeat
    interval_minutes: 1440  # Daily
    prompt_file: prompts/research-question.md
    fan_out:
      - "researcher-1"
      - "researcher-2"
      - "researcher-3"
    enabled: true

  - name: "Synthesize Results"
    event: agent.completed
    source_session:
      - "researcher-1"
      - "researcher-2"
      - "researcher-3"
    prompt_file: prompts/synthesize.md
    enabled: true
`},{id:`sequential-chain`,name:`Sequential Chain`,description:`智能体A → 智能体B → 智能体C流水线`,explanation:`Creates a multi-step pipeline where each agent triggers the next via agent.completed events. The first session starts on a timer; subsequent sessions each listen for the previous one to finish. Each session needs its own cue.yaml - commented sections show what goes where.`,yaml:`# Session A config:
subscriptions:
  - name: "Step 1"
    event: time.heartbeat
    interval_minutes: 120
    prompt_file: prompts/step-1.md
    enabled: true

# Session B config (separate .maestro/cue.yaml):
# subscriptions:
#   - name: "Step 2"
#     event: agent.completed
#     source_session: "session-a"
#     prompt_file: prompts/step-2.md

# Session C config (separate .maestro/cue.yaml):
# subscriptions:
#   - name: "Step 3"
#     event: agent.completed
#     source_session: "session-b"
#     prompt_file: prompts/step-3.md
`},{id:`debate`,name:`Debate`,description:`两个智能体轮流工作，主持人进行总结`,explanation:`Fans out a topic to two opposing agents (pro/con), then synthesizes their arguments once both finish. Use for decision-making, design reviews, or any scenario where you want contrasting perspectives before reaching a conclusion.`,yaml:`# Moderator session: kicks off debate, synthesizes at end
subscriptions:
  - name: "Start Debate"
    event: time.heartbeat
    interval_minutes: 1440
    prompt_file: prompts/debate-topic.md
    fan_out:
      - "debater-pro"
      - "debater-con"
    enabled: true

  - name: "Synthesize Debate"
    event: agent.completed
    source_session:
      - "debater-pro"
      - "debater-con"
    prompt_file: prompts/debate-synthesis.md
    enabled: true
`},{id:`pr-review`,name:`PR Review`,description:`自动审核新的 GitHub 拉取请求`,explanation:`Polls GitHub for new pull requests at a configurable interval. Filters let you skip drafts, bot PRs, or target specific labels. The repo is auto-detected from your git remote, or you can set it explicitly. Reference {{CUE_NEW_COMMENTS}} in your prompt to receive comments posted since the last fire when re-trigger is enabled.`,yaml:`subscriptions:
  - name: "Review New PRs"
    event: github.pull_request
    # repo: "owner/repo"  # optional - auto-detected from git remote
    poll_minutes: 5
    # retrigger_on_comments: true   # re-fire on new activity (comments, edits, reviews)
    # max_notifications: 10         # per-PR cap on re-fires (0 = unlimited)
    prompt_file: prompts/pr-review.md
    filter:
      author: "!dependabot[bot]"
      draft: false
    enabled: true
`},{id:`issue-triage`,name:`Issue Triage`,description:`自动分类新的 GitHub 问题`,explanation:`Polls GitHub for new issues and runs a triage prompt against each one. Useful for auto-labeling, prioritizing, assigning, or responding to incoming issues. Add filters to narrow by label, author, or other fields. Reference {{CUE_NEW_COMMENTS}} in your prompt to receive comments posted since the last fire when re-trigger is enabled.`,yaml:`subscriptions:
  - name: "Triage New Issues"
    event: github.issue
    # repo: "owner/repo"  # optional - auto-detected from git remote
    poll_minutes: 10
    # retrigger_on_comments: true   # re-fire on new activity (comments, edits, labels)
    # max_notifications: 10         # per-issue cap on re-fires (0 = unlimited)
    prompt_file: prompts/issue-triage.md
    enabled: true
`},{id:`label-routing`,name:`Label Routing`,description:`当标签出现在拉取请求或问题中时，立即运行智能体`,explanation:`Watches GitHub label activity and fires when a label is added, so applying a label becomes the button that starts the work. Choose whether to watch pull requests, issues, or both, and list the labels that should fire (omit gh_labels to fire on any label). {{CUE_GH_LABEL}} carries the label that landed and {{CUE_GH_LABEL_ACTOR}} carries who applied it. Labels already present when the subscription is first saved never fire - only new ones do.`,yaml:`subscriptions:
  - name: "Work Labeled PRs"
    event: github.label
    # repo: "owner/repo"  # optional - auto-detected from git remote
    gh_label_target: pr   # pr | issue | both (default: both)
    gh_labels:
      - "ready-to-merge"
    poll_minutes: 2
    prompt_file: prompts/labeled-pr.md
    enabled: true
`},{id:`task-queue`,name:`Task Queue`,description:`处理来自目录的待处理 markdown 任务`,explanation:`Watches markdown files for unchecked task items (- [ ]) and processes them one at a time. Template variables like {{CUE_TASK_FILE}} and {{CUE_TASK_LIST}} are available in your prompt so the agent knows exactly what to work on.`,yaml:`subscriptions:
  - name: "Process Task Queue"
    event: task.pending
    watch: "tasks/**/*.md"
    poll_minutes: 1
    prompt_file: prompts/process-task.md
    enabled: true

# Template variables available in your prompt:
#   {{CUE_TASK_FILE}}      - Full path to the file with pending tasks
#   {{CUE_TASK_FILE_NAME}} - File name (e.g., "sprint-tasks.md")
#   {{CUE_TASK_COUNT}}     - Number of unchecked tasks found
#   {{CUE_TASK_LIST}}      - Formatted list of pending tasks with line numbers
#   {{CUE_TASK_CONTENT}}   - Full file content (truncated to 10K chars)
`},{id:`cli-trigger`,name:`CLI Trigger`,description:`通过maestro-cli按需触发`,explanation:"Fires only when explicitly triggered from the command line with `maestro-cli cue trigger <name>`. Supports an optional `--prompt` flag to override or supply the prompt at invocation time. Ideal for deployment scripts, CI/CD integration, or ad-hoc automation.",yaml:`subscriptions:
  - name: "deploy"
    event: cli.trigger
    prompt: "Run the deployment pipeline for the current branch"
    enabled: true

# Usage:
#   maestro-cli cue trigger deploy
#   maestro-cli cue trigger deploy --prompt "Deploy to staging only"
#
# Template variables available in your prompt:
#   {{CUE_CLI_PROMPT}} - The prompt text passed via --prompt flag (empty if not provided)
`},{id:`webhook-received`,name:`Webhook`,description:`通过HTTP从任何外部服务触发`,explanation:"Maestro runs a local HTTP listener (default port 17997, loopback only) that turns an inbound POST into a Cue run. Any service that can send a webhook works: GitHub, GitLab, Slack, CI systems, your own scripts. Every subscription needs a secret - set `secret_env` to keep the value out of the committed cue.yaml. Use `signature_header` for senders that sign the body (GitHub, GitLab) instead of presenting the secret directly. Filters read the payload, so one endpoint can drive different pipelines per event type. To take deliveries from the internet, point a tunnel (ngrok, cloudflared) or a reverse proxy at the loopback port rather than binding it publicly.",yaml:`subscriptions:
  - name: "pr-opened"
    event: webhook.received
    webhook:
      path: gh-pr
      secret_env: GH_WEBHOOK_SECRET
      signature_header: X-Hub-Signature-256
    filter:
      webhook_event: pull_request
      body.action: opened
    prompt: |
      A pull request was just opened. Review it.

      {{CUE_WEBHOOK_BODY}}
    enabled: true

# Delivery URL:
#   POST http://127.0.0.1:17997/cue/gh-pr
#
# Without signature_header, the sender presents the secret instead:
#   X-Maestro-Cue-Secret: <secret>   (or  Authorization: Bearer <secret>)
#
# Override the listener with MAESTRO_CUE_WEBHOOK_PORT / MAESTRO_CUE_WEBHOOK_HOST.
#
# Template variables available in your prompt:
#   {{CUE_WEBHOOK_BODY}}        - Payload, pretty-printed JSON (raw text if not JSON)
#   {{CUE_WEBHOOK_EVENT}}       - Vendor event name (e.g. "pull_request")
#   {{CUE_WEBHOOK_PATH}}        - Path segment the delivery arrived on
#   {{CUE_WEBHOOK_DELIVERY_ID}} - Vendor delivery id
#   {{CUE_WEBHOOK_HEADERS}}     - Request headers, secrets redacted
`}],I=t();function L({theme:e,disabled:t,onSelect:n}){return(0,I.jsx)(`div`,{className:`grid grid-cols-2 gap-1.5 shrink-0`,"data-testid":`pattern-presets`,children:F.map(r=>(0,I.jsxs)(`button`,{onClick:()=>n(r),disabled:t,className:`text-left px-2 py-1.5 rounded border text-xs transition-colors hover:opacity-90 disabled:opacity-50`,style:{borderColor:e.colors.border,color:e.colors.textMain,backgroundColor:e.colors.bgActivity},"data-testid":`pattern-${r.id}`,children:[(0,I.jsx)(`div`,{className:`font-medium truncate`,children:r.name}),(0,I.jsx)(`div`,{className:`truncate mt-0.5`,style:{color:e.colors.textDim,fontSize:10},children:r.description})]},r.id))})}function R({pattern:e,theme:t,onClose:n}){let r=(0,j.useCallback)(async()=>{await p(e.yaml)&&m(void 0,`Pattern YAML Copied`)},[e.yaml]);return(0,I.jsxs)(_,{theme:t,title:e.name,priority:c.CUE_PATTERN_PREVIEW,onClose:n,width:560,maxHeight:`70vh`,closeOnBackdropClick:!0,testId:`cue-pattern-preview`,footer:(0,I.jsx)(`div`,{className:`flex justify-end w-full`,children:(0,I.jsxs)(`button`,{onClick:r,className:`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium transition-colors`,style:{backgroundColor:E,color:t.colors.accentForeground},children:[(0,I.jsx)(f,{className:`w-3.5 h-3.5`}),`复制到剪贴板`]})}),children:[(0,I.jsx)(`p`,{className:`text-xs leading-relaxed mb-3`,style:{color:t.colors.textDim},children:e.explanation}),(0,I.jsx)(`pre`,{className:`rounded border p-3 text-xs font-mono whitespace-pre-wrap overflow-x-auto`,style:{backgroundColor:t.colors.bgActivity,borderColor:t.colors.border,color:t.colors.textMain},children:e.yaml})]})}var z=`Describe what you want to automate...`;function B({theme:e,chatMessages:t,chatInput:n,onChatInputChange:r,chatBusy:i,chatEndRef:a,onSend:o,onKeyDown:s}){return(0,I.jsxs)(I.Fragment,{children:[(0,I.jsx)(`h3`,{className:`text-xs font-bold uppercase tracking-wider shrink-0`,style:{color:e.colors.textDim},children:`人工智能辅助`}),(0,I.jsxs)(`div`,{className:`flex-1 overflow-y-auto min-h-0 space-y-2`,"data-testid":`ai-chat-history`,children:[t.length===0&&!i&&(0,I.jsx)(`p`,{className:`text-xs`,style:{color:e.colors.textDim},children:`描述你想要自动化的内容。智能体将编辑配置文件，并能够回答问题。`}),t.map((t,n)=>(0,I.jsx)(`div`,{className:`rounded px-2.5 py-1.5 text-xs whitespace-pre-wrap`,style:{backgroundColor:t.role===`user`?`${E}15`:e.colors.bgActivity,color:e.colors.textMain},"data-testid":`chat-message-${t.role}`,children:t.text},n)),i&&(0,I.jsxs)(`div`,{className:`flex items-center gap-2 px-2.5 py-1.5 text-xs`,style:{color:e.colors.textDim},"data-testid":`chat-busy-indicator`,children:[(0,I.jsx)(h,{size:12}),`智能体正在工作...`]}),(0,I.jsx)(`div`,{ref:a})]}),(0,I.jsxs)(`div`,{className:`flex gap-1.5 shrink-0`,children:[(0,I.jsx)(`textarea`,{value:n,onChange:e=>r(e.target.value),onKeyDown:s,placeholder:z,disabled:i,rows:2,className:`flex-1 p-2 rounded border bg-transparent outline-none text-xs resize-none disabled:opacity-50`,style:{borderColor:e.colors.border,color:e.colors.textMain},"data-testid":`ai-chat-input`}),(0,I.jsx)(`button`,{onClick:o,disabled:!n.trim()||i,className:`self-end p-2 rounded transition-colors disabled:opacity-50 disabled:cursor-not-allowed shrink-0`,style:{backgroundColor:n.trim()&&!i?E:e.colors.bgActivity,color:n.trim()&&!i?e.colors.accentForeground:e.colors.textDim},"data-testid":`ai-chat-send`,children:(0,I.jsx)(S,{className:`w-3.5 h-3.5`})})]})]})}function V({theme:e,yamlContent:t,onYamlChange:n,readOnly:r,isValid:i,validationErrors:a}){let o=(0,j.useRef)(null),s=(0,j.useCallback)(e=>{if(e.key===`Tab`){e.preventDefault();let r=e.currentTarget,i=r.selectionStart,a=r.selectionEnd;n(t.substring(0,i)+`  `+t.substring(a)),requestAnimationFrame(()=>{r.selectionStart=r.selectionEnd=i+2})}},[t,n]);return(0,I.jsxs)(`div`,{className:`flex flex-col gap-3 overflow-hidden`,style:{width:`65%`},children:[(0,I.jsx)(`h3`,{className:`text-xs font-bold uppercase tracking-wider shrink-0`,style:{color:e.colors.textDim},children:`YAML配置`}),(0,I.jsx)(`div`,{className:`flex-1 flex rounded border overflow-hidden min-h-0`,style:{borderColor:e.colors.border,opacity:r?.5:1,pointerEvents:r?`none`:`auto`},children:(0,I.jsxs)(`div`,{className:`relative flex-1 min-w-0`,children:[(0,I.jsx)(A,{textareaRef:o,value:t,theme:e}),(0,I.jsx)(`textarea`,{ref:o,value:t,onChange:e=>n(e.target.value),onKeyDown:s,readOnly:r,spellCheck:!1,className:`w-full h-full py-3 pr-3 bg-transparent outline-none text-sm resize-none font-mono leading-[1.35rem]`,style:{color:e.colors.textMain,paddingLeft:k(t).textPaddingLeft},"data-testid":`yaml-editor`})]})}),!i&&a.length>0&&(0,I.jsx)(`div`,{className:`rounded px-3 py-2 text-xs space-y-1 shrink-0`,style:{backgroundColor:`${e.colors.error}15`},"data-testid":`validation-errors`,children:a.map((t,n)=>(0,I.jsx)(`div`,{style:{color:e.colors.error},children:t},n))})]})}function H({isOpen:e,onClose:t,projectRoot:n,sessionId:i,theme:u}){let[f,p]=(0,j.useState)(``),[m,h]=(0,j.useState)(``),[S,k]=(0,j.useState)([]),[A,N]=(0,j.useState)(!0),[F,z]=(0,j.useState)(!0),H=(0,j.useRef)(),U=s(a(i)),W=!x(y(`cueModal`));(0,j.useEffect)(()=>{if(!e)return;let t=!1;async function i(){z(!0);try{let e=await d.readYaml(n);if(t)return;let i=e??`# .maestro/cue.yaml
# Define event-driven subscriptions for your agents.
#
# subscriptions:
#   - name: "initialize workspace"
#     event: app.startup
#     prompt: prompts/workspace-init.md
#     enabled: true
#
#   - name: "code review on change"
#     event: file.changed
#     watch: "src/**/*.ts"
#     prompt: prompts/review.md
#     enabled: true
#
#   - name: "hourly security audit"
#     event: time.heartbeat
#     interval_minutes: 60
#     prompt: prompts/security-audit.md
#     enabled: true
#
#   - name: "deploy after tests pass"
#     event: agent.completed
#     source_session: "test-runner"
#     prompt: prompts/deploy.md
#     enabled: true
#
#   - name: "review new PRs"
#     event: github.pull_request
#     poll_minutes: 5
#     # retrigger_on_comments: true   # re-fire when a PR receives new activity
#     # max_notifications: 10         # per-PR cap on re-fires (0 = unlimited)
#     prompt: prompts/pr-review.md    # reference {{CUE_NEW_COMMENTS}} for comment context
#     enabled: true
#
#   - name: "triage issues"
#     event: github.issue
#     poll_minutes: 10
#     # retrigger_on_comments: true   # re-fire when an issue receives new activity
#     # max_notifications: 10         # per-issue cap on re-fires (0 = unlimited)
#     prompt: prompts/issue-triage.md # reference {{CUE_NEW_COMMENTS}} for comment context
#     enabled: true
#
#   - name: "work labeled PRs"
#     event: github.label
#     gh_label_target: pr          # pr | issue | both (default both)
#     gh_labels: ["ready-to-merge"] # omit to fire on any label
#     poll_minutes: 2
#     prompt: prompts/labeled-pr.md  # {{CUE_GH_LABEL}} is the label that landed
#     enabled: true
#
#   - name: "process task queue"
#     event: task.pending
#     watch: "tasks/**/*.md"
#     poll_minutes: 1
#     prompt: prompts/process-task.md
#     enabled: true
#
#   - name: "deploy"
#     event: cli.trigger
#     prompt: "Run the deployment pipeline for the current branch"
#     enabled: true
#
# settings:
#   timeout_minutes: 30
#   timeout_on_fail: break
#   max_concurrent: 1
#   queue_size: 512
`;p(i),h(i);try{let e=await d.validateYaml(i);t||(N(e.valid),k(e.errors))}catch(e){r(e,{extra:{operation:`cueYamlEditor.loadValidate`,projectRoot:n}}),t||(N(!1),k([`Failed to validate YAML: ${e instanceof Error?e.message:String(e)}`]))}}catch(e){if(t)return;r(e,{extra:{operation:`cueYamlEditor.loadRead`,projectRoot:n}}),p(M),h(M)}finally{t||z(!1)}}return i(),()=>{t=!0}},[e,n]);let G=(0,j.useCallback)(e=>{H.current&&clearTimeout(H.current),H.current=setTimeout(async()=>{try{let t=await d.validateYaml(e);N(t.valid),k(t.errors)}catch{N(!1),k([`Failed to validate YAML`])}},500)},[]);(0,j.useEffect)(()=>()=>{H.current&&clearTimeout(H.current)},[]);let K=(0,j.useCallback)(e=>{p(e),G(e)},[G]),q=(0,j.useCallback)(async()=>{if(A){await d.writeYaml(n,f);try{await d.refreshSession(i,n)}catch(e){r(e,{extra:{operation:`cueYamlEditor.refreshSession`,projectRoot:n,sessionId:i}}),o({type:`warning`,title:`Cue 配置已保存，但引擎没有重新加载`,message:e instanceof Error?`${e.message} -重新打开编辑器以重试`:`重新打开编辑器以尝试重新加载`})}t()}},[A,n,f,i,t]),[J,Y]=(0,j.useState)(null),{chatMessages:ee,chatInput:te,setChatInput:ne,chatBusy:X,chatEndRef:re,handleChatSend:ie,handleChatKeyDown:ae}=P({sessionId:i,projectRoot:n,isOpen:e,onYamlRefresh:(0,j.useCallback)(async()=>{try{let e=await d.readYaml(n);if(e!=null){p(e),h(e);try{let t=await d.validateYaml(e);N(t.valid),k(t.errors)}catch(e){r(e,{extra:{operation:`cueYamlEditor.refreshValidate`,projectRoot:n}}),N(!1),k([`Failed to validate YAML: ${e instanceof Error?e.message:String(e)}`])}}}catch(e){r(e,{extra:{operation:`cueYamlEditor.refreshRead`,projectRoot:n}})}},[n])}),Z=(0,j.useCallback)(e=>{(!X||window.confirm(`AI辅助功能仍然有效。是否离开并取消操作？`))&&(f===m||window.confirm(`还有未保存的更改，要放弃吗？`))&&(t(),b().openCueModalWithTab(e))},[t,X,f,m]),Q=(0,j.useCallback)(()=>{(!X||window.confirm(`AI辅助功能仍然有效。是否关闭并取消操作？`))&&(f===m||window.confirm(`还有未保存的更改，要放弃吗？`))&&t()},[f,m,X,t]);if(!e)return null;let oe=f!==m,$=`编辑 . Maestro /cue.yaml ${U?.name?` - ${U.name}`:``}`,se=W?(0,I.jsxs)(`div`,{className:`p-4 border-b flex items-center justify-between shrink-0`,style:{borderColor:u.colors.border},children:[(0,I.jsxs)(`div`,{className:`flex items-center gap-2`,children:[(0,I.jsx)(T,{className:`w-4 h-4`,style:{color:E}}),(0,I.jsx)(`h2`,{className:`text-sm font-bold`,style:{color:u.colors.textMain},children:$}),(0,I.jsxs)(`div`,{className:`flex items-center gap-1 ml-3 rounded-md p-0.5`,style:{backgroundColor:u.colors.bgActivity},children:[(0,I.jsxs)(`button`,{onClick:()=>Z(`dashboard`),className:`flex items-center gap-1.5 px-3 py-1 rounded text-xs font-medium transition-colors hover:opacity-80`,style:{color:u.colors.textDim},children:[(0,I.jsx)(D,{className:`w-3.5 h-3.5`}),`概览面板`]}),(0,I.jsxs)(`button`,{onClick:()=>Z(`pipeline`),className:`flex items-center gap-1.5 px-3 py-1 rounded text-xs font-medium transition-colors hover:opacity-80`,style:{color:u.colors.textDim},children:[(0,I.jsx)(O,{className:`w-3.5 h-3.5`}),`管道图`]})]})]}),(0,I.jsx)(v,{onClick:Q,ariaLabel:`关闭模式`,color:u.colors.textDim,children:(0,I.jsx)(l,{className:`w-4 h-4`})})]}):void 0;return(0,I.jsxs)(I.Fragment,{children:[(0,I.jsx)(_,{theme:u,title:$,priority:c.CUE_YAML_EDITOR,onClose:Q,width:1200,maxHeight:`85vh`,closeOnBackdropClick:!1,headerIcon:(0,I.jsx)(T,{className:`w-4 h-4`,style:{color:E}}),customHeader:se,testId:`cue-yaml-editor`,footer:(0,I.jsxs)(`div`,{className:`flex items-center justify-between w-full`,children:[(0,I.jsx)(`div`,{className:`flex items-center gap-2 text-xs`,children:A?(0,I.jsxs)(I.Fragment,{children:[(0,I.jsx)(C,{className:`w-3.5 h-3.5`,style:{color:u.colors.success}}),(0,I.jsx)(`span`,{style:{color:u.colors.success},children:`有效的YAML格式`})]}):(0,I.jsxs)(I.Fragment,{children:[(0,I.jsx)(w,{className:`w-3.5 h-3.5`,style:{color:u.colors.error}}),(0,I.jsxs)(`span`,{style:{color:u.colors.error},children:[S.length,` 错误`,S.length===1?``:`s`]})]})}),(0,I.jsx)(g,{theme:u,onCancel:Q,cancelLabel:`退出`,onConfirm:q,confirmLabel:`保存`,confirmDisabled:!A||!oe||X})]}),children:F?(0,I.jsx)(`div`,{className:`text-center py-12 text-sm`,style:{color:u.colors.textDim},children:`加载 YAML...`}):(0,I.jsxs)(`div`,{className:`flex gap-4`,style:{height:`calc(85vh - 140px)`,maxHeight:600},children:[(0,I.jsxs)(`div`,{className:`flex flex-col gap-3 overflow-hidden`,style:{width:`35%`},children:[(0,I.jsx)(`h3`,{className:`text-xs font-bold uppercase tracking-wider shrink-0`,style:{color:u.colors.textDim},children:`从模式开始`}),(0,I.jsx)(L,{theme:u,disabled:X,onSelect:e=>Y(e)}),(0,I.jsx)(`div`,{className:`w-full border-t shrink-0`,style:{borderColor:u.colors.border}}),(0,I.jsx)(B,{theme:u,chatMessages:ee,chatInput:te,onChatInputChange:ne,chatBusy:X,chatEndRef:re,onSend:ie,onKeyDown:ae})]}),(0,I.jsx)(`div`,{className:`w-px self-stretch shrink-0`,style:{backgroundColor:u.colors.border}}),(0,I.jsx)(V,{theme:u,yamlContent:f,onYamlChange:K,readOnly:X,isValid:A,validationErrors:S})]})}),J&&(0,I.jsx)(R,{pattern:J,theme:u,onClose:()=>Y(null)})]})}export{H as CueYamlEditor};