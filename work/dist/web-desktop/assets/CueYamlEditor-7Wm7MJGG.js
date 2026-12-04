import{a as Q}from"./rolldown-runtime-Dwys_PaA.js";import{Au as Z,Bi as ee,Ji as te,Na as se,Pa as re,Pd as ne,h as ae,m as z,qu as k}from"./ui-Bf0lDkUG.js";import{i as oe,n as ie}from"./vendor-react-BgYChrJX.js";import{d as G,p as le}from"./useModalLayer-C7UrC8f-.js";import{n as ce}from"./trash-2-CkDPEd1u.js";import{t as de}from"./check-circle-i1MpRZ1r.js";import{t as pe}from"./x-circle-CIUTF-6p.js";import{t as B}from"./zap-_UT-sCLU.js";import{B as ue,X as $,_r as me,tt as V}from"./settingsStore-CyL3xfby.js";import{t as R}from"./sentry-BZdl8w8b.js";import{n as M}from"./cue-pipeline-types-C7J784S7.js";import{I as he,N as fe,R as ge}from"./diagramLabelContrast-COZJrz1l.js";import{an as be,cr as ye,in as ve,mr as xe}from"./main-D8l8bYyQ.js";var r=Q(oe()),K=`# .maestro/cue.yaml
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
`,we=`You are configuring maestro-cue.yaml for the user. Be terse. Plain text only - no markdown, no code fences, no bullet lists, no formatting.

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

Edit the file directly using your tools. After editing, summarize what you changed in 1-2 short sentences. If you need clarification, ask briefly.`;function _e({sessionId:t,projectRoot:n,isOpen:a,onYamlRefresh:i}){const[s,c]=(0,r.useState)([]),[f,g]=(0,r.useState)(""),[l,d]=(0,r.useState)(!1),b=(0,r.useRef)(null),m=(0,r.useRef)(`${t}-cue-assist-${Date.now()}`),p=(0,r.useRef)([]),S=(0,r.useRef)(""),T=(0,r.useRef)(null),u=V($(t));(0,r.useEffect)(()=>{a&&(p.current.forEach(h=>h()),p.current=[],c([]),g(""),d(!1),b.current=null,m.current=`${t}-cue-assist-${Date.now()}`)},[a,t]),(0,r.useEffect)(()=>()=>{p.current.forEach(h=>h()),p.current=[]},[]),(0,r.useEffect)(()=>{T.current?.scrollIntoView({behavior:window.matchMedia("(prefers-reduced-motion: reduce)").matches?"auto":"smooth"})},[s,l]);const E=(0,r.useCallback)(async()=>{const h=f.trim();if(!h||!u||l)return;g(""),c(w=>[...w,{role:"user",text:h}]),d(!0),S.current="";const P=s.length===0,L=`${n}/.maestro/cue.yaml`,O=P?`${we}

The config file is at: ${L}

${h}`:h;try{const w=await me({session:u}),N=await ee({sessionId:m.current,toolType:u.toolType,cwd:n,prompt:O,appendSystemPrompt:w,agentSessionId:b.current??void 0,sessionCustomPath:u.customPath,sessionCustomArgs:u.customArgs,sessionAdditionalDirectories:u.additionalDirectories,sessionCustomEnvVars:u.customEnvVars,sessionCustomModel:u.customModel,sessionCustomContextWindow:u.customContextWindow,sessionSshRemoteConfig:u.sessionSshRemoteConfig});if(!N){c(y=>[...y,{role:"assistant",text:"Agent not available. Is the agent installed?"}]),d(!1);return}const U=window.maestro.process.onData((y,x)=>{y===m.current&&(S.current+=x)});p.current.push(U);const H=window.maestro.process.onSessionId((y,x)=>{y===m.current&&(b.current=x)});p.current.push(H);const j=()=>{const y=p.current;p.current=[],y.forEach(x=>x())},I=window.maestro.process.onExit(y=>{if(y===m.current){j();const x=S.current.trim()||"Done.";c(A=>[...A,{role:"assistant",text:x}]),d(!1),i()}});p.current.push(I);const _=window.maestro.process.onAgentError((y,x)=>{if(y===m.current){const A=x.message||"Agent encountered an error.";c(D=>[...D,{role:"assistant",text:A}]),d(!1),j()}});p.current.push(_),await window.maestro.process.spawn(N)}catch{c(w=>[...w,{role:"assistant",text:"Failed to start agent."}]),d(!1),p.current.forEach(w=>w()),p.current=[]}},[f,u,n,s.length,l,i]);return{chatMessages:s,chatInput:f,setChatInput:g,chatBusy:l,chatEndRef:T,handleChatSend:E,handleChatKeyDown:(0,r.useCallback)(h=>{h.key==="Enter"&&!h.shiftKey&&(h.preventDefault(),E())},[E])}}var Ce=[{id:"startup",name:"Startup",description:"Run once when the application starts",explanation:"Fires a single time when the Maestro application launches. Perfect for workspace setup, dependency installation, or health checks. Does not re-fire on YAML hot-reload or when toggling Cue on/off.",yaml:`subscriptions:
  - name: "Initialize Workspace"
    event: app.startup
    prompt_file: prompts/workspace-init.md
    enabled: true
`},{id:"heartbeat-task",name:"Heartbeat",description:"Single agent on a recurring timer",explanation:"Runs a prompt on a fixed interval (e.g. every 60 minutes). Fires immediately on start, then repeats. Great for periodic maintenance, status checks, or recurring reports. Adjust interval_minutes and point prompt to your markdown file.",yaml:`subscriptions:
  - name: "Heartbeat Task"
    event: time.heartbeat
    interval_minutes: 60
    prompt_file: prompts/scheduled-task.md
    enabled: true
`},{id:"scheduled-times",name:"Scheduled",description:"Run at specific times and days",explanation:"Fires at exact clock times on specific days of the week. Unlike heartbeat (every N minutes), scheduled triggers use schedule_times for HH:MM times and optional schedule_days to limit to certain days. Perfect for morning standups, end-of-day reports, or weekly maintenance.",yaml:`subscriptions:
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
`},{id:"file-enrichment",name:"File Enrichment",description:"React to file changes",explanation:"Triggers whenever files matching the watch glob are created or modified. Use for auto-generating docs, running linters, updating tests, or enriching files with metadata. Adjust the watch pattern to target specific directories or file types.",yaml:`subscriptions:
  - name: "File Enrichment"
    event: file.changed
    watch: "src/**/*"
    prompt_file: prompts/enrich.md
    enabled: true
`},{id:"reactive",name:"Reactive",description:"Trigger on agent completion",explanation:"Fires when a specific agent session finishes its work. Use to chain agents - e.g. run tests after code generation, or deploy after tests pass. Set source_session to the name of the agent you want to react to.",yaml:`subscriptions:
  - name: "React to Completion"
    event: agent.completed
    source_session: "trigger-session"
    prompt_file: prompts/react.md
    enabled: true
`},{id:"research-swarm",name:"Research Swarm",description:"Fan-out to multiple agents, fan-in to synthesize",explanation:"Sends the same prompt to multiple agents in parallel (fan-out), then waits for all to finish before running a synthesis prompt (fan-in). Perfect for research, competitive analysis, or getting diverse perspectives on a problem.",yaml:`# Orchestrator session: fans out research, then synthesizes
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
`},{id:"sequential-chain",name:"Sequential Chain",description:"Agent A → Agent B → Agent C pipeline",explanation:"Creates a multi-step pipeline where each agent triggers the next via agent.completed events. The first session starts on a timer; subsequent sessions each listen for the previous one to finish. Each session needs its own cue.yaml - commented sections show what goes where.",yaml:`# Session A config:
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
`},{id:"debate",name:"Debate",description:"Two agents take turns, moderator synthesizes",explanation:"Fans out a topic to two opposing agents (pro/con), then synthesizes their arguments once both finish. Use for decision-making, design reviews, or any scenario where you want contrasting perspectives before reaching a conclusion.",yaml:`# Moderator session: kicks off debate, synthesizes at end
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
`},{id:"pr-review",name:"PR Review",description:"Auto-review new GitHub pull requests",explanation:"Polls GitHub for new pull requests at a configurable interval. Filters let you skip drafts, bot PRs, or target specific labels. The repo is auto-detected from your git remote, or you can set it explicitly. Reference {{CUE_NEW_COMMENTS}} in your prompt to receive comments posted since the last fire when re-trigger is enabled.",yaml:`subscriptions:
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
`},{id:"issue-triage",name:"Issue Triage",description:"Auto-triage new GitHub issues",explanation:"Polls GitHub for new issues and runs a triage prompt against each one. Useful for auto-labeling, prioritizing, assigning, or responding to incoming issues. Add filters to narrow by label, author, or other fields. Reference {{CUE_NEW_COMMENTS}} in your prompt to receive comments posted since the last fire when re-trigger is enabled.",yaml:`subscriptions:
  - name: "Triage New Issues"
    event: github.issue
    # repo: "owner/repo"  # optional - auto-detected from git remote
    poll_minutes: 10
    # retrigger_on_comments: true   # re-fire on new activity (comments, edits, labels)
    # max_notifications: 10         # per-issue cap on re-fires (0 = unlimited)
    prompt_file: prompts/issue-triage.md
    enabled: true
`},{id:"label-routing",name:"Label Routing",description:"Run an agent the moment a label lands on a PR or issue",explanation:"Watches GitHub label activity and fires when a label is added, so applying a label becomes the button that starts the work. Choose whether to watch pull requests, issues, or both, and list the labels that should fire (omit gh_labels to fire on any label). {{CUE_GH_LABEL}} carries the label that landed and {{CUE_GH_LABEL_ACTOR}} carries who applied it. Labels already present when the subscription is first saved never fire - only new ones do.",yaml:`subscriptions:
  - name: "Work Labeled PRs"
    event: github.label
    # repo: "owner/repo"  # optional - auto-detected from git remote
    gh_label_target: pr   # pr | issue | both (default: both)
    gh_labels:
      - "ready-to-merge"
    poll_minutes: 2
    prompt_file: prompts/labeled-pr.md
    enabled: true
`},{id:"task-queue",name:"Task Queue",description:"Process pending markdown tasks from a directory",explanation:"Watches markdown files for unchecked task items (- [ ]) and processes them one at a time. Template variables like {{CUE_TASK_FILE}} and {{CUE_TASK_LIST}} are available in your prompt so the agent knows exactly what to work on.",yaml:`subscriptions:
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
`},{id:"cli-trigger",name:"CLI Trigger",description:"On-demand trigger via maestro-cli",explanation:"Fires only when explicitly triggered from the command line with `maestro-cli cue trigger <name>`. Supports an optional `--prompt` flag to override or supply the prompt at invocation time. Ideal for deployment scripts, CI/CD integration, or ad-hoc automation.",yaml:`subscriptions:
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
`},{id:"webhook-received",name:"Webhook",description:"Trigger from any external service over HTTP",explanation:"Maestro runs a local HTTP listener (default port 17997, loopback only) that turns an inbound POST into a Cue run. Any service that can send a webhook works: GitHub, GitLab, Slack, CI systems, your own scripts. Every subscription needs a secret - set `secret_env` to keep the value out of the committed cue.yaml. Use `signature_header` for senders that sign the body (GitHub, GitLab) instead of presenting the secret directly. Filters read the payload, so one endpoint can drive different pipelines per event type. To take deliveries from the internet, point a tunnel (ngrok, cloudflared) or a reverse proxy at the loopback port rather than binding it publicly.",yaml:`subscriptions:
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
`}],e=ie();function ke({theme:t,disabled:n,onSelect:a}){return(0,e.jsx)("div",{className:"grid grid-cols-2 gap-1.5 shrink-0","data-testid":"pattern-presets",children:Ce.map(i=>(0,e.jsxs)("button",{onClick:()=>a(i),disabled:n,className:"text-left px-2 py-1.5 rounded border text-xs transition-colors hover:opacity-90 disabled:opacity-50",style:{borderColor:t.colors.border,color:t.colors.textMain,backgroundColor:t.colors.bgActivity},"data-testid":`pattern-${i.id}`,children:[(0,e.jsx)("div",{className:"font-medium truncate",children:i.name}),(0,e.jsx)("div",{className:"truncate mt-0.5",style:{color:t.colors.textDim,fontSize:10},children:i.description})]},i.id))})}function Ee({pattern:t,theme:n,onClose:a}){const i=(0,r.useCallback)(async()=>{await re(t.yaml)&&se(void 0,"Pattern YAML Copied")},[t.yaml]);return(0,e.jsxs)(z,{theme:n,title:t.name,priority:G.CUE_PATTERN_PREVIEW,onClose:a,width:560,maxHeight:"70vh",closeOnBackdropClick:!0,testId:"cue-pattern-preview",footer:(0,e.jsx)("div",{className:"flex justify-end w-full",children:(0,e.jsxs)("button",{onClick:i,className:"inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium transition-colors",style:{backgroundColor:M,color:n.colors.accentForeground},children:[(0,e.jsx)(ne,{className:"w-3.5 h-3.5"}),"Copy to Clipboard"]})}),children:[(0,e.jsx)("p",{className:"text-xs leading-relaxed mb-3",style:{color:n.colors.textDim},children:t.explanation}),(0,e.jsx)("pre",{className:"rounded border p-3 text-xs font-mono whitespace-pre-wrap overflow-x-auto",style:{backgroundColor:n.colors.bgActivity,borderColor:n.colors.border,color:n.colors.textMain},children:t.yaml})]})}var Se="Describe what you want to automate...";function Te({theme:t,chatMessages:n,chatInput:a,onChatInputChange:i,chatBusy:s,chatEndRef:c,onSend:f,onKeyDown:g}){return(0,e.jsxs)(e.Fragment,{children:[(0,e.jsx)("h3",{className:"text-xs font-bold uppercase tracking-wider shrink-0",style:{color:t.colors.textDim},children:"AI Assist"}),(0,e.jsxs)("div",{className:"flex-1 overflow-y-auto min-h-0 space-y-2","data-testid":"ai-chat-history",children:[n.length===0&&!s&&(0,e.jsx)("p",{className:"text-xs",style:{color:t.colors.textDim},children:"Describe what you want to automate. The agent will edit the config file and can answer questions."}),n.map((l,d)=>(0,e.jsx)("div",{className:"rounded px-2.5 py-1.5 text-xs whitespace-pre-wrap",style:{backgroundColor:l.role==="user"?`${M}15`:t.colors.bgActivity,color:t.colors.textMain},"data-testid":`chat-message-${l.role}`,children:l.text},d)),s&&(0,e.jsxs)("div",{className:"flex items-center gap-2 px-2.5 py-1.5 text-xs",style:{color:t.colors.textDim},"data-testid":"chat-busy-indicator",children:[(0,e.jsx)(te,{size:12}),"Agent is working..."]}),(0,e.jsx)("div",{ref:c})]}),(0,e.jsxs)("div",{className:"flex gap-1.5 shrink-0",children:[(0,e.jsx)("textarea",{value:a,onChange:l=>i(l.target.value),onKeyDown:g,placeholder:Se,disabled:s,rows:2,className:"flex-1 p-2 rounded border bg-transparent outline-none text-xs resize-none disabled:opacity-50",style:{borderColor:t.colors.border,color:t.colors.textMain},"data-testid":"ai-chat-input"}),(0,e.jsx)("button",{onClick:f,disabled:!a.trim()||s,className:"self-end p-2 rounded transition-colors disabled:opacity-50 disabled:cursor-not-allowed shrink-0",style:{backgroundColor:a.trim()&&!s?M:t.colors.bgActivity,color:a.trim()&&!s?t.colors.accentForeground:t.colors.textDim},"data-testid":"ai-chat-send",children:(0,e.jsx)(ce,{className:"w-3.5 h-3.5"})})]})]})}function Ne({theme:t,yamlContent:n,onYamlChange:a,readOnly:i,isValid:s,validationErrors:c}){const f=(0,r.useRef)(null),g=(0,r.useCallback)(l=>{if(l.key==="Tab"){l.preventDefault();const d=l.currentTarget,b=d.selectionStart,m=d.selectionEnd;a(n.substring(0,b)+"  "+n.substring(m)),requestAnimationFrame(()=>{d.selectionStart=d.selectionEnd=b+2})}},[n,a]);return(0,e.jsxs)("div",{className:"flex flex-col gap-3 overflow-hidden",style:{width:"65%"},children:[(0,e.jsx)("h3",{className:"text-xs font-bold uppercase tracking-wider shrink-0",style:{color:t.colors.textDim},children:"YAML Configuration"}),(0,e.jsx)("div",{className:"flex-1 flex rounded border overflow-hidden min-h-0",style:{borderColor:t.colors.border,opacity:i?.5:1,pointerEvents:i?"none":"auto"},children:(0,e.jsxs)("div",{className:"relative flex-1 min-w-0",children:[(0,e.jsx)(ve,{textareaRef:f,value:n,theme:t}),(0,e.jsx)("textarea",{ref:f,value:n,onChange:l=>a(l.target.value),onKeyDown:g,readOnly:i,spellCheck:!1,className:"w-full h-full py-3 pr-3 bg-transparent outline-none text-sm resize-none font-mono leading-[1.35rem]",style:{color:t.colors.textMain,paddingLeft:be(n).textPaddingLeft},"data-testid":"yaml-editor"})]})}),!s&&c.length>0&&(0,e.jsx)("div",{className:"rounded px-3 py-2 text-xs space-y-1 shrink-0",style:{backgroundColor:`${t.colors.error}15`},"data-testid":"validation-errors",children:c.map((l,d)=>(0,e.jsx)("div",{style:{color:t.colors.error},children:l},d))})]})}function qe({isOpen:t,onClose:n,projectRoot:a,sessionId:i,theme:s}){const[c,f]=(0,r.useState)(""),[g,l]=(0,r.useState)(""),[d,b]=(0,r.useState)([]),[m,p]=(0,r.useState)(!0),[S,T]=(0,r.useState)(!0),u=(0,r.useRef)(),E=V($(i)),h=!ge(he("cueModal"));(0,r.useEffect)(()=>{if(!t)return;let o=!1;async function v(){T(!0);try{const Y=await k.readYaml(a);if(o)return;const q=Y??`# .maestro/cue.yaml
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
`;f(q),l(q);try{const C=await k.validateYaml(q);o||(p(C.valid),b(C.errors))}catch(C){R(C,{extra:{operation:"cueYamlEditor.loadValidate",projectRoot:a}}),o||(p(!1),b([`Failed to validate YAML: ${C instanceof Error?C.message:String(C)}`]))}}catch(Y){if(o)return;R(Y,{extra:{operation:"cueYamlEditor.loadRead",projectRoot:a}}),f(K),l(K)}finally{o||T(!1)}}return v(),()=>{o=!0}},[t,a]);const P=(0,r.useCallback)(o=>{u.current&&clearTimeout(u.current),u.current=setTimeout(async()=>{try{const v=await k.validateYaml(o);p(v.valid),b(v.errors)}catch{p(!1),b(["Failed to validate YAML"])}},500)},[]);(0,r.useEffect)(()=>()=>{u.current&&clearTimeout(u.current)},[]);const L=(0,r.useCallback)(o=>{f(o),P(o)},[P]),O=(0,r.useCallback)(async()=>{if(m){await k.writeYaml(a,c);try{await k.refreshSession(i,a)}catch(o){R(o,{extra:{operation:"cueYamlEditor.refreshSession",projectRoot:a,sessionId:i}}),ue({type:"warning",title:"Cue config saved but engine did not reload",message:o instanceof Error?`${o.message} - reopen the editor to retry.`:"Reopen the editor to retry the reload."})}n()}},[m,a,c,i,n]),[w,N]=(0,r.useState)(null),U=(0,r.useCallback)(async()=>{try{const o=await k.readYaml(a);if(o!=null){f(o),l(o);try{const v=await k.validateYaml(o);p(v.valid),b(v.errors)}catch(v){R(v,{extra:{operation:"cueYamlEditor.refreshValidate",projectRoot:a}}),p(!1),b([`Failed to validate YAML: ${v instanceof Error?v.message:String(v)}`])}}}catch(o){R(o,{extra:{operation:"cueYamlEditor.refreshRead",projectRoot:a}})}},[a]),{chatMessages:H,chatInput:j,setChatInput:I,chatBusy:_,chatEndRef:y,handleChatSend:x,handleChatKeyDown:A}=_e({sessionId:i,projectRoot:a,isOpen:t,onYamlRefresh:U}),D=(0,r.useCallback)(o=>{_&&!window.confirm("AI assist is still working. Leave and cancel the operation?")||c!==g&&!window.confirm("You have unsaved changes. Discard them?")||(n(),fe().openCueModalWithTab(o))},[n,_,c,g]),F=(0,r.useCallback)(()=>{_&&!window.confirm("AI assist is still working. Close and cancel the operation?")||c!==g&&!window.confirm("You have unsaved changes. Discard them?")||n()},[c,g,_,n]);if(!t)return null;const X=c!==g,W=`Edit .maestro/cue.yaml${E?.name?` - ${E.name}`:""}`,J=h?(0,e.jsxs)("div",{className:"p-4 border-b flex items-center justify-between shrink-0",style:{borderColor:s.colors.border},children:[(0,e.jsxs)("div",{className:"flex items-center gap-2",children:[(0,e.jsx)(B,{className:"w-4 h-4",style:{color:M}}),(0,e.jsx)("h2",{className:"text-sm font-bold",style:{color:s.colors.textMain},children:W}),(0,e.jsxs)("div",{className:"flex items-center gap-1 ml-3 rounded-md p-0.5",style:{backgroundColor:s.colors.bgActivity},children:[(0,e.jsxs)("button",{onClick:()=>D("dashboard"),className:"flex items-center gap-1.5 px-3 py-1 rounded text-xs font-medium transition-colors hover:opacity-80",style:{color:s.colors.textDim},children:[(0,e.jsx)(ye,{className:"w-3.5 h-3.5"}),"Dashboard"]}),(0,e.jsxs)("button",{onClick:()=>D("pipeline"),className:"flex items-center gap-1.5 px-3 py-1 rounded text-xs font-medium transition-colors hover:opacity-80",style:{color:s.colors.textDim},children:[(0,e.jsx)(xe,{className:"w-3.5 h-3.5"}),"Pipeline Graph"]})]})]}),(0,e.jsx)(Z,{onClick:F,ariaLabel:"Close modal",color:s.colors.textDim,children:(0,e.jsx)(le,{className:"w-4 h-4"})})]}):void 0;return(0,e.jsxs)(e.Fragment,{children:[(0,e.jsx)(z,{theme:s,title:W,priority:G.CUE_YAML_EDITOR,onClose:F,width:1200,maxHeight:"85vh",closeOnBackdropClick:!1,headerIcon:(0,e.jsx)(B,{className:"w-4 h-4",style:{color:M}}),customHeader:J,testId:"cue-yaml-editor",footer:(0,e.jsxs)("div",{className:"flex items-center justify-between w-full",children:[(0,e.jsx)("div",{className:"flex items-center gap-2 text-xs",children:m?(0,e.jsxs)(e.Fragment,{children:[(0,e.jsx)(de,{className:"w-3.5 h-3.5",style:{color:s.colors.success}}),(0,e.jsx)("span",{style:{color:s.colors.success},children:"Valid YAML"})]}):(0,e.jsxs)(e.Fragment,{children:[(0,e.jsx)(pe,{className:"w-3.5 h-3.5",style:{color:s.colors.error}}),(0,e.jsxs)("span",{style:{color:s.colors.error},children:[d.length," error",d.length!==1?"s":""]})]})}),(0,e.jsx)(ae,{theme:s,onCancel:F,cancelLabel:"Exit",onConfirm:O,confirmLabel:"Save",confirmDisabled:!m||!X||_})]}),children:S?(0,e.jsx)("div",{className:"text-center py-12 text-sm",style:{color:s.colors.textDim},children:"Loading YAML..."}):(0,e.jsxs)("div",{className:"flex gap-4",style:{height:"calc(85vh - 140px)",maxHeight:600},children:[(0,e.jsxs)("div",{className:"flex flex-col gap-3 overflow-hidden",style:{width:"35%"},children:[(0,e.jsx)("h3",{className:"text-xs font-bold uppercase tracking-wider shrink-0",style:{color:s.colors.textDim},children:"Start from a pattern"}),(0,e.jsx)(ke,{theme:s,disabled:_,onSelect:o=>N(o)}),(0,e.jsx)("div",{className:"w-full border-t shrink-0",style:{borderColor:s.colors.border}}),(0,e.jsx)(Te,{theme:s,chatMessages:H,chatInput:j,onChatInputChange:I,chatBusy:_,chatEndRef:y,onSend:x,onKeyDown:A})]}),(0,e.jsx)("div",{className:"w-px self-stretch shrink-0",style:{backgroundColor:s.colors.border}}),(0,e.jsx)(Ne,{theme:s,yamlContent:c,onYamlChange:L,readOnly:_,isValid:m,validationErrors:d})]})}),w&&(0,e.jsx)(Ee,{pattern:w,theme:s,onClose:()=>N(null)})]})}export{qe as CueYamlEditor};

//# sourceMappingURL=CueYamlEditor-7Wm7MJGG.js.map