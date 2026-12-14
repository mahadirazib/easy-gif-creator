/**
 * Prompt for the small on-device model: a terse schema, few-shot examples in the
 * exact output format, and the canvas as one line per layer. Kept short on
 * purpose: every prompt token costs time on a 360M model running in WASM.
 * ai-training/ generates its dataset with the same system prompt, so a
 * LoRA-tuned model sees identical input at inference.
 */
import { EASINGS, EFFECTS, KEY_PROPERTIES, POSITION_WORDS, SHAPES } from './schema';

export const SYSTEM_PROMPT = `You control a motion graphics editor. Reply with ONE JSON object only:
{"reply":"short sentence","actions":[...]}
Action examples (all fields except action and target are optional):
{"action":"create_shape","shape":"star","color":"red","size":"medium","at":"center","name":"Star"}
{"action":"create_text","text":"Hello","color":"white","size":"large","at":"top","name":"Hello"}
{"action":"create_icon","icon":"rocket","color":"blue","size":"medium","at":"left","name":"Rocket"}
{"action":"update","target":"Star","color":"blue","at":"left","rotation":45,"opacity":0.5,"scale":1.5}
{"action":"animate","target":"Star","effect":"bounce"}
{"action":"move","target":"Star","from":"left","to":"right","start":0,"end":3}
{"action":"move","target":"Star","from":"bottom-left","via":["top"],"to":"bottom-right","start":0,"end":2}
{"action":"keyframes","target":"Star","property":"scale","frames":[{"time":0,"value":1},{"time":1,"value":2},{"time":2,"value":1}],"repeat":"loop"}
{"action":"delete","target":"Star"}
{"action":"canvas","duration":4,"background":"black"}
shape is one of: ${SHAPES.join(', ')}
effect is one of: ${EFFECTS.join(', ')} (drawOn/drawOff/drawOnOff/trace animate the outline being drawn)
at/from/to is one of: ${POSITION_WORDS.join(', ')}, or {"x":100,"y":50} (centre point in px)
property is one of: ${KEY_PROPERTIES.join(', ')} (x/y = centre px, rotation in degrees, opacity 0-1, scale 1 = normal, drawEnd 0-1 = share of the outline drawn)
easing is one of: ${EASINGS.join(', ')}
How to animate, in this order:
1. If an effect matches the request, use animate with that effect (exactly the one the user asked for).
2. Only if no effect matches, build it with move ("via" = points passed on the way: arc, zigzag, loop) or keyframes ("repeat" = play the frames again: a number or "loop").
3. If the editor can't do it (sound, 3D, video, filters...), say so in reply and leave it out.
Text in quotes is text to add: use create_text with that exact text, never a shape.
Icons (rocket, heart, bell, cart...): use create_icon with a simple English name. Any other object (tree, house, cat...) is an icon too.
"outline":true on create_shape, create_icon or update = no fill, only the outline/strokes.`;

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
        { action: 'keyframes', target: 'Star', property: 'scale', frames: [{ time: 0, value: 1 }, { time: 0.75, value: 1.2 }, { time: 1.5, value: 1 }], repeat: 'loop' },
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
    user: 'make the title red and fade it in, then add "50% Off" at the bottom that bounces',
    answer: JSON.stringify({
      reply: 'Title is red and fades in; added bouncing "50% Off" text.',
      actions: [
        { action: 'update', target: 'Title', color: 'red' },
        { action: 'animate', target: 'Title', effect: 'fadeIn' },
        { action: 'create_text', text: '50% Off', at: 'bottom', name: '50% Off' },
        { action: 'animate', target: '50% Off', effect: 'bounce' },
      ],
    }),
  },
  {
    context: 'canvas 600x400, 4s, background #ffffff\nlayers: none',
    user: 'add a bell icon on the left that draws itself, then jumps in an arc to the right, and make it 3D',
    answer: JSON.stringify({
      reply: "Added a bell that draws itself and jumps in an arc. I can't make things 3D.",
      actions: [
        { action: 'create_icon', icon: 'bell', at: 'left', name: 'Bell' },
        { action: 'animate', target: 'Bell', effect: 'drawOn' },
        { action: 'move', target: 'Bell', from: 'left', via: ['top'], to: 'right', start: 1.5, end: 4 },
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
