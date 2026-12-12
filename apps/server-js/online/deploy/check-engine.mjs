// Fail startup before inviting players into a queue with no usable match engine.
import {createKickaboutEngine} from '../../src/kickabout-engine.mjs';

await createKickaboutEngine({
  gamepack: process.env.KICKABOUT_GAMEPACK,
  toolsDirectory: process.env.JAVA_TOOLS_DIR,
});
console.log('Kickabout simulation loaded');
