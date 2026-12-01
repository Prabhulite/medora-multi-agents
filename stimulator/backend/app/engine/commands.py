"""Commands you give an agent.

Human brain: understands simple phrases. AI brain (agent has an API key): Claude maps free text onto the SAME
small set of actions, so an AI agent can never do more than a human-brain agent. HMS data is only changed by
patient journeys; the Super Admin's "hire" command creates staff because you asked for it.
"""
from __future__ import annotations

import asyncio
import re
from typing import Literal

from pydantic import BaseModel

from ..ai import brain
from ..interpreter.catalog import ROLE_DEFS, SUPER_ADMIN_ID
from ..world import World

ROLE_WORDS = {"receptionist": ["recept", "front desk"], "doctor": ["doctor", "physician"], "emergency": ["emergency", "er doctor"],
              "nurse": ["nurse"], "lab": ["lab", "technician"], "radiology": ["radiolog", "x-ray", "xray"],
              "pharmacist": ["pharmac"], "billing": ["billing", "cashier", "accountant"], "ward": ["ward"]}


class CommandPlan(BaseModel):
    action: Literal["move", "return", "say", "status", "hire", "none"]
    room: str = ""
    role: str = ""
    reply: str = ""


def find_room(world: World, text: str) -> str | None:
    t = text.lower()
    for rid, room in world.map.rooms.items():
        if rid in t or room["name"].lower() in t or room["name"].lower().split()[0] in t:
            return rid
    return None


def find_role(text: str) -> str | None:
    t = text.lower()
    if "ward" in t:
        return "ward"
    if "emergency" in t:
        return "emergency"
    for role, words in ROLE_WORDS.items():
        if any(w in t for w in words):
            return role
    return None


def human_plan(world: World, agent_id: str, text: str) -> CommandPlan:
    t = text.strip().lower()
    if agent_id == SUPER_ADMIN_ID and re.search(r"\b(hire|recruit|create|add)\b", t):
        role = find_role(t)
        return CommandPlan(action="hire", role=role or "", reply="" if role else "Which role? e.g. 'hire a nurse'.")
    if re.search(r"\b(back|return|station|desk)\b", t):
        return CommandPlan(action="return")
    if m := re.match(r"(?:say|tell|announce)\s+(.+)", text.strip(), re.IGNORECASE):
        return CommandPlan(action="say", reply=m.group(1))
    if re.search(r"\b(go|walk|come|move|visit)\b", t):
        room = find_room(world, t)
        return CommandPlan(action="move", room=room or "", reply="" if room else "Which room? e.g. 'go to pharmacy'.")
    if re.search(r"status|doing|busy|what|report", t):
        return CommandPlan(action="status")
    extra = " hire <role>," if agent_id == SUPER_ADMIN_ID else ""
    return CommandPlan(action="none", reply=f"Sorry, I understand: go to <room>, return to station,{extra} say <text>, status.")


async def ai_plan(world: World, agent_id: str, text: str) -> CommandPlan:
    rooms = ", ".join(f"{rid} ({r['name']})" for rid, r in world.map.rooms.items())
    roles = ", ".join(ROLE_DEFS)
    system = (brain.PERSONA.format(**world.profile(agent_id)) +
              f"\nThe tester gave you a command. Choose ONE action: move (to a room id from: {rooms}), return (to your station), "
              f"say (reply = what you say out loud), status (reply = short status), "
              + (f"hire (role from: {roles}), " if agent_id == SUPER_ADMIN_ID else "")
              + "or none (reply = why you can't). Put your spoken reply in `reply`.")
    response = await brain.client(agent_id).messages.parse(model=brain.load()["model"], max_tokens=1500, system=system,
                                                           messages=[{"role": "user", "content": text}], output_format=CommandPlan,
                                                           output_config={"effort": "low"})
    plan = response.parsed_output
    if response.stop_reason == "refusal" or plan is None:
        return CommandPlan(action="none", reply="I can't do that.")
    if plan.action == "hire" and agent_id != SUPER_ADMIN_ID:
        return CommandPlan(action="none", reply="Only the Super Admin can hire staff.")
    return plan


async def run_command(world: World, agent_id: str, text: str, start_hire) -> dict:
    agent = world.agents[agent_id]
    if agent.is_patient:
        return {"ok": False, "reply": "Patients follow their own journey; you can talk to them in chat."}
    used_ai = brain.agent_enabled(agent_id)
    plan = await ai_plan(world, agent_id, text) if used_ai else human_plan(world, agent_id, text)
    lock = world.locks.get(agent_id)
    busy = (lock is not None and lock.locked()) or agent.status in {"WORKING", "BUSY"}
    await world.feed(f"🎙️ You → {agent.name}: \"{text}\"", "system", agent_id)
    reply = plan.reply
    if plan.action in {"move", "return"} and busy:
        reply = f"I'm busy with {agent.current_task or 'a patient'} — I'll stay here for now."
    elif plan.action == "move":
        room = plan.room if plan.room in world.map.rooms else None
        if room:
            reply = reply or f"On my way to {world.map.rooms[room]['name']}."
            world.background[agent_id] = asyncio.create_task(world.move(agent_id, world.beside(world.map.spot(room, "patient"), agent_id), "your command"))
        else:
            reply = reply or "I don't know that room."
    elif plan.action == "return":
        reply = reply or "Heading back to my station."
        world.background[agent_id] = asyncio.create_task(world.move(agent_id, agent.home, "your command"))
    elif plan.action == "status":
        reply = reply or (f"I'm working on: {agent.current_task}." if agent.current_task else
                          f"Free at {world.map.rooms.get(agent.room or '', {}).get('name', agent.room)}. Done {int(agent.stats.get('tasks', 0))} task(s) so far.")
    elif plan.action == "hire":
        role = plan.role if plan.role in ROLE_DEFS else find_role(plan.role or text)
        if role:
            reply = reply or f"Hiring a {ROLE_DEFS[role]['label'].lower()} now."
            start_hire(role)
        else:
            reply = reply or "Which role should I hire?"
    await world.say(agent_id, reply, ai=used_ai)
    return {"ok": plan.action != "none", "reply": reply, "action": plan.action, "brain": "ai" if used_ai else "human"}
