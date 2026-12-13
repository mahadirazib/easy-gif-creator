/**
 * Prompt for the small on-device model: a terse schema, few-shot examples in the
 * exact output format, and the canvas as one line per layer. Kept short on
 * purpose: every prompt token costs time on a 360M model running in WASM.
 * ai-training/ generates its dataset with the same system prompt, so a
 * LoRA-tuned model sees identical input at inference.
 */
import { EFFECTS, POSITION_WORDS, SHAPES } from './schema';

export const SYSTEM_PROMPT = `You control a motion graphics editor. Reply with ONE JSON object only:
{"reply":"short sentence","actions":[...]}
Action examples (all fields except action and target are optional):
{"action":"create_shape","shape":"star","color":"red","size":"medium","at":"center","name":"Star"}
{"action":"create_text","text":"Hello","color":"white","size":48,"at":"top","name":"Title"}
{"action":"update","target":"Star","color":"blue","at":"left","rotation":45,"opacity":0.5,"scale":1.5}
{"action":"animate","target":"Star","effect":"bounce"}
{"action":"move","target":"Star","from":"left","to":"right","start":0,"end":3}
{"action":"keyframes","target":"Star","property":"scale","frames":[{"time":0,"value":1},{"time":1,"value":2}]}
{"action":"delete","target":"Star"}
{"action":"canvas","duration":4,"background":"black"}
shape is one of: ${SHAPES.join(', ')}
effect is one of: ${EFFECTS.join(', ')}
at/from/to is one of: ${POSITION_WORDS.join(', ')}, or {"x":100,"y":50} (centre point in px)
property is one of: x, y, scale, rotation, opacity, color
Use exactly the effect the user asked for.
Target a layer by its name, a group name, "selected", or a part tag like "wheels".
Use "name" in create actions so later actions can target the new layer.`;

export interface FewShot {
  user: string;
  context: string;
  answer: string;
}

export const FEW_SHOTS: FewShot[] = [
  {
    context: 'canvas 500x500, 3s, background #ffffff\nlayers: none',
    user: 'Add a yellow star in the center and make it spin and pulse',
    answer: JSON.stringify({
      reply: 'Added a yellow star that spins.',
      actions: [
        { action: 'create_shape', shape: 'star', color: 'yellow', size: 'medium', at: 'center', name: 'Star' },
        { action: 'animate', target: 'Star', effect: 'spin' },
        { action: 'keyframes', target: 'Star', property: 'scale', frames: [{ time: 0, value: 1 }, { time: 0.75, value: 1.2 }, { time: 1.5, value: 1 }, { time: 2.25, value: 1.2 }, { time: 3, value: 1 }] },
      ],
    }),
  },
  {
    context:
      'canvas 800x400, 4s, background #ffffff\nlayers (bottom to top):\n- "body" svg-path x=200 y=120 w=400 h=140 #e11d48 group="car" tags=large\n- "path 2" svg-path x=250 y=220 w=80 h=80 #111827 group="car" tags=round/bottom/left/small/wheel\n- "path 3" svg-path x=470 y=220 w=80 h=80 #111827 group="car" tags=round/bottom/right/small/wheel\ngroup "car": "body", "path 2", "path 3"',
    user: 'Rotate the wheels of my car and move it from left to right',
    answer: JSON.stringify({
      reply: 'The wheels spin while the car drives across.',
      actions: [
        { action: 'animate', target: 'car wheels', effect: 'spin' },
        { action: 'move', target: 'car', from: 'offscreen-left', to: 'offscreen-right', start: 0, end: 4 },
      ],
    }),
  },
  {
    context: 'canvas 600x300, 3s, background #0f172a\nlayers (bottom to top):\n- "Title" text x=150 y=120 w=300 h=60 text="Hello" #ffffff',
    user: 'make the title red and fade it in, then add a small blue circle at the bottom that bounces',
    answer: JSON.stringify({
      reply: 'Title is red and fades in; added a bouncing blue circle.',
      actions: [
        { action: 'update', target: 'Title', color: 'red' },
        { action: 'animate', target: 'Title', effect: 'fadeIn' },
        { action: 'create_shape', shape: 'circle', color: 'blue', size: 'small', at: 'bottom', name: 'Ball' },
        { action: 'animate', target: 'Ball', effect: 'bounce' },
      ],
    }),
  },
];

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export function userTurn(context: string, request: string): string {
  return `Canvas:\n${context}\n\nRequest: ${request}`;
}

/** Full chat for the model. `fewShots` can be 0 for a LoRA-tuned model that already knows the format. */
export function buildMessages(context: string, request: string, history: { user: string; answer: string }[] = [], fewShots = FEW_SHOTS.length): ChatMessage[] {
  const msgs: ChatMessage[] = [{ role: 'system', content: SYSTEM_PROMPT }];
  for (const s of FEW_SHOTS.slice(0, fewShots)) {
    msgs.push({ role: 'user', content: userTurn(s.context, s.user) }, { role: 'assistant', content: s.answer });
  }
  // Recent turns (without their old canvas) help with follow-ups like "make it faster".
  for (const h of history.slice(-2)) msgs.push({ role: 'user', content: `Request: ${h.user}` }, { role: 'assistant', content: h.answer });
  msgs.push({ role: 'user', content: userTurn(context, request) });
  return msgs;
}
