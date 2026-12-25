/// <reference lib="webworker" />
import { GraphSimulation } from './simulation';
import type { FromWorker, ToWorker } from './engine';

const sim = new GraphSimulation();
let version = 0;

self.onmessage = (event: MessageEvent<ToWorker>) => {
  const message = event.data;
  switch (message.type) {
    case 'graph': {
      sim.setGraph(message.graph, message.mode);
      const state = message.state;
      sim.nodes.forEach((node, i) => {
        node.x = state[i * 4];
        node.y = state[i * 4 + 1];
        node.vx = state[i * 4 + 2];
        node.vy = state[i * 4 + 3];
      });
      sim.ctrl.set(message.ctrl);
      sim.ctrlV.fill(0);
      version = message.version;
      break;
    }
    case 'mode':
      sim.setMode(message.mode);
      break;
    case 'display':
      sim.setDisplay(message.display);
      break;
    case 'reduced':
      sim.reducedMotion = message.value;
      break;
    case 'drag':
      sim.drag(message.id, message.x, message.y);
      break;
    case 'release':
      sim.release();
      break;
    case 'wake':
      sim.wake(1);
      break;
    case 'step': {
      const moving = sim.step(message.dt);
      const n = sim.nodes.length;
      const size = n * 4 + sim.ctrl.length;
      const data = message.buffer && message.buffer.length === size ? message.buffer : new Float32Array(size);
      for (let i = 0; i < n; i++) {
        const node = sim.nodes[i];
        data[i * 4] = node.x;
        data[i * 4 + 1] = node.y;
        data[i * 4 + 2] = node.vx;
        data[i * 4 + 3] = node.vy;
      }
      data.set(sim.ctrl, n * 4);
      const reply: FromWorker = { version, moving, data };
      (self as DedicatedWorkerGlobalScope).postMessage(reply, [data.buffer]);
      break;
    }
  }
};
