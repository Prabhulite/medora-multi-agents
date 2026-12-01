import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import type { AgentState, AiSettings, ScreenFrame } from '../types';
import { Badge, ROLE_EMOJI } from './ui';
import { ComputerMonitor } from './ComputerMonitor';

interface Msg { role: 'user' | 'assistant'; content: string; error?: boolean }
const chatStore: Record<string, Msg[]> = {};
const cmdStore: Record<string, Msg[]> = {};

const QUICK_COMMANDS: Record<string, string[]> = {
  superadmin: ['hire a receptionist', 'hire a doctor', 'hire a nurse', 'hire a pharmacist', 'hire a billing executive', 'status'],
  default: ['status', 'go to reception', 'go to pharmacy', 'return to station', 'say Good morning everyone!'],
};

export function AgentDrawer({ agent, ai, following, onFollow, onClose, onAiChange, frame }: {
  agent: AgentState; ai: AiSettings; following?: boolean; onFollow?: () => void; onClose: () => void; onAiChange: (a: AiSettings) => void;
  frame?: ScreenFrame;
}) {
  const [tab, setTab] = useState<'screen' | 'activity' | 'command' | 'chat' | 'brain'>(agent.is_patient ? 'chat' : frame ? 'screen' : 'command');
  const [, force] = useState(0);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [key, setKey] = useState('');
  const [keyMsg, setKeyMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const isAi = agent.brain === 'ai';
  const ownKey = ai.agent_keys?.[agent.id];
  const chats = (chatStore[agent.id] ??= []);
  const cmds = (cmdStore[agent.id] ??= []);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [chats.length, cmds.length, busy, tab]);

  const push = (store: Msg[], m: Msg) => { store.push(m); force((n) => n + 1); };
  const sendChat = async (message: string) => {
    if (!message.trim() || busy) return;
    const history = chats.filter((m) => !m.error).map(({ role, content }) => ({ role, content }));
    push(chats, { role: 'user', content: message }); setText(''); setBusy(true);
    try { push(chats, { role: 'assistant', content: (await api.chat(agent.id, message, history)).reply }); }
    catch (e) { push(chats, { role: 'assistant', content: (e as Error).message, error: true }); }
    setBusy(false);
  };
  const sendCommand = async (command: string) => {
    if (!command.trim() || busy) return;
    push(cmds, { role: 'user', content: command }); setText(''); setBusy(true);
    try { const r = await api.command(agent.id, command); push(cmds, { role: 'assistant', content: `${r.reply}${r.brain === 'ai' ? '  ✨' : ''}`, error: !r.ok }); }
    catch (e) { push(cmds, { role: 'assistant', content: (e as Error).message, error: true }); }
    setBusy(false);
  };
  const saveKey = async (value: string | null) => {
    setBusy(true); setKeyMsg(null);
    try { onAiChange(await api.setAgentKey(agent.id, value)); setKey(''); setKeyMsg({ ok: true, text: value ? 'Key verified — this agent now thinks with Claude.' : 'Own key removed.' }); }
    catch (e) { setKeyMsg({ ok: false, text: (e as Error).message }); }
    setBusy(false);
  };
  const first = agent.name.replace(/^Dr\. /, '').split(' ')[0];
  const tabs = agent.is_patient ? (['chat', 'brain'] as const) : (['screen', 'command', 'chat', 'activity', 'brain'] as const);
  const label = { screen: '🖥 Screen', command: '🎙️ Command', chat: '💬 Chat', activity: '📋 Activity', brain: isAi ? '🧠 AI' : '🧠 Brain' };

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="flex items-center gap-3 p-3 border-b border-slate-200" style={{ background: `linear-gradient(90deg, ${agent.color}22, white)` }}>
        <div className="h-14 w-14 rounded-2xl flex items-center justify-center text-3xl shadow-inner" style={{ background: agent.color + '33', boxShadow: `inset 0 0 0 3px ${agent.color}` }}>
          {agent.is_patient ? '🤒' : agent.role === 'superadmin' ? '🛡️' : ROLE_EMOJI[agent.role] ?? '🙂'}
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-lg font-bold truncate">{agent.name}</div>
          <div className="text-xs text-slate-600 flex flex-wrap items-center gap-1.5">
            <span className="mono">{agent.id}</span> · {agent.department} <Badge status={agent.status} />
            <span className={`text-[10px] font-bold rounded px-1.5 py-0.5 ${isAi ? 'bg-violet-600 text-white' : 'bg-slate-200 text-slate-700'}`}>{isAi ? '🧠 AI brain' : '🧍 Human brain'}</span>
          </div>
          {agent.current_task && <div className="text-xs mt-0.5 text-purple-700 truncate">▶ {agent.current_task}</div>}
        </div>
        {onFollow && <button className={`btn !text-xs ${following ? '!bg-blue-600 !text-white' : ''}`} onClick={onFollow}>🎥 {following ? 'Following' : 'Follow'}</button>}
        <button className="text-slate-400 hover:text-slate-700 text-xl" onClick={onClose}>✕</button>
      </div>
      <div className="flex text-sm border-b border-slate-200">
        {tabs.map((t) => (
          <button key={t} className={`flex-1 py-2 font-medium ${tab === t ? 'border-b-2 border-violet-600 text-violet-700' : 'text-slate-500'}`} onClick={() => setTab(t)}>{label[t]}</button>
        ))}
      </div>

      {tab === 'screen' && (
        <div className="p-3 overflow-auto bg-slate-100">
          <ComputerMonitor agent={agent} frame={frame} />
          <p className="text-xs text-slate-500 mt-2">Live view of {agent.name.split(' (')[0]}'s browser — they sign in to Medora with their own account and type into its real screens.</p>
        </div>
      )}
      {tab === 'activity' && (
        <div className="p-3 text-sm space-y-2 overflow-auto">
          <div className="grid grid-cols-3 gap-2 text-center">
            {[['Tasks', agent.stats.tasks], ['Passed', agent.stats.passed], ['Failed', agent.stats.failed], ['HMS calls', agent.stats.api_calls],
              ['Lines said', agent.stats.lines], ['Walked', `${Math.round(agent.stats.walk_s ?? 0)}s`]].map(([k, v]) => (
              <div key={k as string} className="rounded-lg bg-slate-50 border border-slate-200 py-1.5"><div className="text-lg font-bold">{v ?? 0}</div><div className="text-[11px] text-slate-500">{k}</div></div>
            ))}
          </div>
          {agent.last_said && <div className="rounded-lg bg-white border border-slate-200 p-2 text-sm">💬 “{agent.last_said}”</div>}
          <div><b>Can do:</b> <span className="mono text-xs">{agent.permissions.join(', ')}</span></div>
          <div className="font-semibold">Activity log</div>
          <div className="mono text-[11px] bg-slate-50 rounded p-2 max-h-96 overflow-auto">{agent.history.length ? [...agent.history].reverse().map((h, i) => <div key={i}>{h}</div>) : 'No activity yet'}</div>
        </div>
      )}

      {(tab === 'command' || tab === 'chat') && (
        <>
          <div className="flex-1 overflow-auto p-3 space-y-2 min-h-0 bg-slate-50/60">
            {tab === 'chat' && !isAi && (
              <div className="text-center text-sm text-slate-600 space-y-2 py-4">
                <div className="text-4xl">🧍</div>
                <div><b>{agent.name}</b> has a human brain: they follow their duties and your <b>commands</b>{agent.is_patient ? '' : ' (Command tab)'}.</div>
                <div>To talk freely, give them an AI brain in the <button className="underline text-violet-700" onClick={() => setTab('brain')}>Brain tab</button>.</div>
              </div>
            )}
            {tab === 'command' && cmds.length === 0 && (
              <div className="text-xs text-slate-500 space-y-2 text-center pt-2">
                <div>{isAi ? 'Type any instruction — the AI brain maps it to a safe action.' : 'Human brain — try one of these:'}</div>
                <div className="flex flex-wrap justify-center gap-1">
                  {(QUICK_COMMANDS[agent.role] ?? QUICK_COMMANDS.default).map((q) => (
                    <button key={q} className="rounded-full border border-violet-200 bg-white px-2.5 py-1 text-violet-700 hover:bg-violet-50" onClick={() => sendCommand(q)}>{q}</button>
                  ))}
                </div>
              </div>
            )}
            {(tab === 'chat' ? (isAi ? chats : []) : cmds).map((m, i) => (
              <div key={i} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                <div className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm whitespace-pre-wrap shadow-sm ${m.role === 'user' ? 'bg-violet-600 text-white rounded-br-sm'
                  : m.error ? 'bg-red-50 text-red-800 border border-red-200' : 'bg-white border border-slate-200 rounded-bl-sm'}`}>{m.content}</div>
              </div>
            ))}
            {busy && <div className="text-xs text-slate-500 animate-pulse">{first} is {tab === 'chat' ? 'typing' : 'responding'}…</div>}
            <div ref={end} />
          </div>
          {(tab === 'command' || isAi) && (
            <form className="p-2 border-t border-slate-200 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (tab === 'chat') sendChat(text); else sendCommand(text); }}>
              <input className="input !text-base" placeholder={tab === 'chat' ? `Talk to ${first}…` : `Command ${first}… e.g. ${agent.role === 'superadmin' ? 'hire a nurse' : 'go to pharmacy'}`}
                value={text} onChange={(e) => setText(e.target.value)} disabled={busy} />
              <button className="btn btn-primary" disabled={busy || !text.trim()}>{tab === 'chat' ? 'Send' : 'Order'}</button>
            </form>
          )}
        </>
      )}

      {tab === 'brain' && (
        <div className="p-4 space-y-3 text-sm overflow-auto">
          <div className={`rounded-xl p-3 ${isAi ? 'bg-violet-50 border border-violet-200' : 'bg-slate-50 border border-slate-200'}`}>
            <div className="font-semibold">{isAi ? '🧠 Thinking with Claude' : '🧍 Human brain (default)'}</div>
            <div className="text-slate-600 text-xs mt-1">
              {isAi ? `Using ${ownKey ? `their own key (${ownKey})` : `the shared key (${ai.key_hint})`}. They talk naturally, answer questions and interpret free-form commands.`
                : 'Follows hospital procedure and simple commands. Give an API key to let this agent think and talk with AI.'}
            </div>
          </div>
          <label className="label">Give {first} their own Claude API key</label>
          <div className="flex gap-2">
            <input type="password" className="input mono" placeholder="sk-ant-…" value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off" />
            <button className="btn btn-primary" disabled={!key.trim() || busy} onClick={() => saveKey(key.trim())}>Give key</button>
          </div>
          {ownKey && <button className="btn btn-danger" disabled={busy} onClick={() => saveKey(null)}>Remove {first}'s own key</button>}
          <p className="text-xs text-slate-500">The key is verified, stored only on this computer, and never shown again. AI only talks and interprets commands — HMS work and PASS/FAIL stay rule-based.</p>
          {busy && <div className="text-indigo-700 text-xs">Checking key…</div>}
          {keyMsg && <div className={`text-sm rounded-lg px-3 py-2 ${keyMsg.ok ? 'bg-green-50 text-green-800' : 'bg-red-50 text-red-800'}`}>{keyMsg.text}</div>}
        </div>
      )}
    </div>
  );
}
