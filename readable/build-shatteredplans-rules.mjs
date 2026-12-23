import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {buildReviewedManifest} from './reviewed-game.mjs';
import {workflowRoot} from './game-export.mjs';
import {namingCoverage} from './naming-coverage.mjs';

// Identities below belong to the pinned Shattered Plans export. Similar names
// in GeoBlox/Monkey Puzzle 2 are corroborating role evidence only.
const classes = {
  oh: ['IntrusiveNode', 'Long key plus two reciprocal links; subclassed by buffers, widgets and sprites.'],
  df: ['DualLinkNode', 'IntrusiveNode subclass with an independent secondary link pair and long key.'],
  pf: ['IntrusiveDeque', 'Sentinel-based deque of IntrusiveNode with forward traversal, removal and counting.'],
  rm: ['IterableNodeHashTable', 'Bucket array of IntrusiveNode implementing Iterable.'],
  fl: ['NodeHashTableIterator', 'Iterator constructed from an IterableNodeHashTable.'],
  up: ['SecondaryNodeDeque', 'Iterable over DualLinkNode secondary links.'],
  ip: ['SecondaryNodeDequeIterator', 'Iterator constructed from a SecondaryNodeDeque.'],
  ob: ['PacketBuffer', 'IntrusiveNode with byte payload and cursor, big-endian primitive, string and RSA operations.'],
  rg: ['ClientException', 'RuntimeException retaining a cause and context text.'],
  li: ['SocketConnector', 'Abstract holder of port and host that creates a Socket.'],
  pa: ['ProxySocketConnector', 'SocketConnector writing an HTTP CONNECT request and consulting the ProxySelector.'],
  kf: ['GameApplet', 'Abstract Applet implementing Runnable and focus/window listeners.'],
  vg: ['UiWidget', 'IntrusiveNode base widget with text, listener and bounds fields.'],
  ii: ['SpriteState', 'DualLinkNode subclass holding the six full/trimmed dimension and offset integers.'],
  bi: ['Sprite', 'SpriteState subclass owning an int pixel array with software blits.'],
  qb: ['PlatformTaskDispatcher', 'Runnable owning a Thread and queued tasks for sockets, reflection, frames and URLs.'],
  ke: ['BufferedSocket', 'Runnable owning a Socket with input/output streams and a buffered writer.'],
  ed: ['MouseInputHandler', 'Implements MouseListener, MouseMotionListener and FocusListener to track the pointer.'],
  ib: ['MouseWheelInput', 'Abstract wheel-input hook with component registration and a delta query.'],
  rb: ['MouseWheelHandler', 'MouseWheelInput subclass implementing MouseWheelListener.'],
  jq: ['GameKeyHandler', 'Implements KeyListener and FocusListener to record key state.'],
  af: ['DelegatingCanvas', 'Canvas wrapping another Component that it delegates to.'],
  qd: ['RasterBuffer', 'Abstract int pixel array with width and height handed to the rasterizer.'],
  ge: ['ImageProducerRasterBuffer', 'RasterBuffer implementing ImageProducer to push pixels to an ImageConsumer.'],
  f: ['WidgetContainer', 'UiWidget owning an IntrusiveDeque of children traversed with cursors.'],
  on: ['IntrusiveDequeCursor', 'Cursor constructed from an IntrusiveDeque, used to iterate widget children.'],
  fs: ['Player', 'Holds the player name, sprites and owned territories; "Star owned by <name>" reads it.'],
  ln: ['Star', 'DualLinkNode with a name, neighbouring stars and fleet state; AI errors say "Star owned by".'],
  sd: ['Territory', 'Contiguous star group looked up by the AI ("Cannot find territory of star").'],
  me: ['VictoryChecker', 'Abstract base of the per-gametype checkers GameState instantiates by gametype.'],
  dc: ['GameState', 'Owns players, stars, territories and instantiates the VictoryChecker by gametype.'],
  hi: ['TaskAi', 'AI whose diagnostics begin "TaskAI can\'t find..." and allocate fleets to tasks.'],
  om: ['ArgbSprite', 'Sprite subclass whose kernels extract alpha with pixel >>> 24.'],
};
const members = {};
const field = (owner, original, descriptor, to, evidence) =>
  members[`F:${owner}.field_${original}:${descriptor}`] = {to, evidence};
const method = (owner, original, descriptor, to, evidence) =>
  members[`M:${owner}.${original}${descriptor}`] = {to, evidence};
const node = 'IntrusiveDeque traverses field_f forward and field_e backward from its sentinel.';
// Reviewed collection instance contracts (raw-collections).
method("fl", "c", "(I)V", "reset", "Clear lastReturned first;int>-77 calls next() on old bucket/cursor state before writing nextBucketIndex1 and pending node from table.buckets[0].next. Preserve partial reset,old-state traversal/failures and constructor guard-107. Complete deque constructor and all instance operations reviewed with exact node-link/cursor context. Preserve original argument widths/domains,overflow,guards,partial reads/writes,aliasing,call/allocation/exception order,modifiers and meaningful existing names. Identifier-only change;no whole-runtime equivalence claim.");
method("pf", "a", "(ZLoh;Lpf;)V", "transferSuffixTo", "Save source tail;true clears static String before source sentinel.previous and start.previous.next boundary writes. Only afterward test start==sentinel;nonempty suffix attaches to target tail with original reciprocal write order. Preserve self/foreign/null alias behavior,cursor state,partial splices and exception-string allocation/failure ordering. Complete deque constructor and all instance operations reviewed with exact node-link/cursor context. Preserve original argument widths/domains,overflow,guards,partial reads/writes,aliasing,call/allocation/exception order,modifiers and meaningful existing names. Identifier-only change;no whole-runtime equivalence claim.");
field("fl", "a", "Loh;", "nextNode", "Role traced through complete owning constructor and all instance operations;preserve every partial/default/exhaustion state.. Exact declaration and complete deque constructor/instance bodies reviewed;preserve defaults,visibility,mutability,aliasing and every guard-dependent/partial write sequence.");
field("fl", "c", "Loh;", "lastReturned", "Role traced through complete owning constructor and all instance operations;preserve every partial/default/exhaustion state.. Exact declaration and complete deque constructor/instance bodies reviewed;preserve defaults,visibility,mutability,aliasing and every guard-dependent/partial write sequence.");
field("fl", "d", "I", "nextBucketIndex", "Role traced through complete owning constructor and all instance operations;preserve every partial/default/exhaustion state.. Exact declaration and complete deque constructor/instance bodies reviewed;preserve defaults,visibility,mutability,aliasing and every guard-dependent/partial write sequence.");
field("fl", "g", "Lrm;", "table", "Role traced through complete owning constructor and all instance operations;preserve every partial/default/exhaustion state.. Exact declaration and complete deque constructor/instance bodies reviewed;preserve defaults,visibility,mutability,aliasing and every guard-dependent/partial write sequence.");
field("pf", "b", "Loh;", "iterationCursor", "Role traced through complete owning constructor and all instance operations;preserve every partial/default/exhaustion state.. Exact declaration and complete deque constructor/instance bodies reviewed;preserve defaults,visibility,mutability,aliasing and every guard-dependent/partial write sequence.");
field("pf", "h", "Loh;", "sentinel", "Role traced through complete owning constructor and all instance operations;preserve every partial/default/exhaustion state.. Exact declaration and complete deque constructor/instance bodies reviewed;preserve defaults,visibility,mutability,aliasing and every guard-dependent/partial write sequence.");
// End reviewed collection instance contracts.

// Reviewed Vorbis Huffman tree contract (audio).
method("vb", "b", "()V", "buildHuffmanTree", "Build canonical codewords from per-entry lengths with32-bit shifts/carry updates,then construct the expandable decode tree with complemented leaf indices. Preserve exact growth,aliasing,overflow and allocation/write order. Complete owning audio context and exact dependency/consumer bindings reviewed. Pre-rename body SHA256 861f8d3cd44db2c6f04a9bf211783979bca6e242a5173617aa83b24c8d5ef888. Identifier-only naming change. Preserve all original argument widths,guards,integer overflow,FP evaluation/casts,partial writes,shared aliases,allocation/call/exception order,modifiers and override bindings. Existing meaningful names and native signatures stay unchanged. No whole-runtime equivalence claim.");
// End reviewed Vorbis Huffman tree contract.

// Reviewed shared audio helper contracts (audio-helpers).
method("rj", "c", "(II)I", "bitLength", "Determine the integer bit width using unsigned shifts by16,8,4,2,1 and accumulated width. Preserve game-specific threshold/guard parameter positions,unused arithmetic,global side effects,early returns and exception wrappers for every input. Pre-rename body SHA256 29b4bff6f5a7b9d2fba5381ea7b5d53dec649252ba514c4610929993fb46e15e. Complete method bodies and their variants reviewed with exact original descriptors,own-field accesses and bound audio caller contexts. Identifier-only naming;preserve argument widths,guards,signed overflow,FP evaluation,shared aliases,all partial writes,call/allocation/exception order,modifiers and override/native bindings. Existing meaningful names remain unchanged;no whole-runtime equivalence claim.");
method("em", "a", "(IBI)I", "integerPower", "Exponentiation-by-squaring helper with signed32-bit multiplication and right shifts. Preserve each actual base/exponent/seed-or-terminal/guard parameter arrangement,global control reads,side effects,early returns and exception wrapper;do not substitute Math.pow. Pre-rename body SHA256 ee1dd0ac86676c754c3ed27f9d0409e1b2fea1a07c4828b6ca1cbc8d9140901a. Complete method bodies and their variants reviewed with exact original descriptors,own-field accesses and bound audio caller contexts. Identifier-only naming;preserve argument widths,guards,signed overflow,FP evaluation,shared aliases,all partial writes,call/allocation/exception order,modifiers and override/native bindings. Existing meaningful names remain unchanged;no whole-runtime equivalence claim.");
// End reviewed shared audio helper contracts.

// Reviewed audio output and generated helper contracts (audio-output).
method("ap", "b", "(Ltn;)V", "resetStreamScheduling", "Recursively clear stream active flags and retained sample scheduling positions using the actual first/next-child traversal methods. Original-body SHA256 be6e30cc16458096fc512f743c285505c98a6957aa677f7573f60263a1c72f21. Identifier-only naming. Retain exact full argument widths/domains,guards,all constants and diagnostic strings,integer overflow,FP/cast order,aliases,partial writes,allocation/call/exception order,declared modifiers and override/native bindings. No intentional native or class-name-literal edits;existing meaningful names remain unchanged. Full owning body variants,compiler-bound field/call identities,helper/interface definitions and service consumers reviewed;no whole-runtime equivalence claim.");
method("ic", "$cfr$sneakyThrow", "(Ljava/lang/Throwable;)Ljava/lang/RuntimeException;", "rethrowUnchecked", "Generic unchecked rethrow helper:private static<T extends Throwable>RuntimeException method(Throwable) throws T;the complete body only throws the same parameter cast to T. Preserve the original generic bound,throws signature,private/static modifiers,original Throwable object and null-input failure. No additional operations,allocations,fields or calls. Complete method/signature/parameter bindings reviewed;body SHA256 bfc8b2fb0688c56c9c4fd5c566d5564ac6748cd8834b17718e6a2fb11b59ef56. Naming only;no native or class-name-literal edits.");
method("jg", "$cfr$sneakyThrow", "(Ljava/lang/Throwable;)Ljava/lang/RuntimeException;", "rethrowUnchecked", "Generic unchecked rethrow helper:private static<T extends Throwable>RuntimeException method(Throwable) throws T;the complete body only throws the same parameter cast to T. Preserve the original generic bound,throws signature,private/static modifiers,original Throwable object and null-input failure. No additional operations,allocations,fields or calls. Complete method/signature/parameter bindings reviewed;body SHA256 bfc8b2fb0688c56c9c4fd5c566d5564ac6748cd8834b17718e6a2fb11b59ef56. Naming only;no native or class-name-literal edits.");
method("kf", "$cfr$lcmp", "(JJ)I", "compareLongValues", "Three-way signed64-bit long comparison:return-1 when left<right,0 when equal,and1 otherwise. Preserve direct long relational/equality comparisons and every value including MIN/MAX;do not replace with subtract-and-cast or change argument widths. Complete method/signature/parameter bindings reviewed;body SHA256 9ef6fead5d77fe57903ffdd530e3c9f0d984fbb1ed776c9c8e3fdcb1cc5cbe7b. Naming only;no native or class-name-literal edits.");
method("pa", "$cfr$sneakyThrow", "(Ljava/lang/Throwable;)Ljava/lang/RuntimeException;", "rethrowUnchecked", "Generic unchecked rethrow helper:private static<T extends Throwable>RuntimeException method(Throwable) throws T;the complete body only throws the same parameter cast to T. Preserve the original generic bound,throws signature,private/static modifiers,original Throwable object and null-input failure. No additional operations,allocations,fields or calls. Complete method/signature/parameter bindings reviewed;body SHA256 bfc8b2fb0688c56c9c4fd5c566d5564ac6748cd8834b17718e6a2fb11b59ef56. Naming only;no native or class-name-literal edits.");
method("qb", "$cfr$sneakyThrow", "(Ljava/lang/Throwable;)Ljava/lang/RuntimeException;", "rethrowUnchecked", "Generic unchecked rethrow helper:private static<T extends Throwable>RuntimeException method(Throwable) throws T;the complete body only throws the same parameter cast to T. Preserve the original generic bound,throws signature,private/static modifiers,original Throwable object and null-input failure. No additional operations,allocations,fields or calls. Complete method/signature/parameter bindings reviewed;body SHA256 bfc8b2fb0688c56c9c4fd5c566d5564ac6748cd8834b17718e6a2fb11b59ef56. Naming only;no native or class-name-literal edits.");
method("r", "$cfr$sneakyThrow", "(Ljava/lang/Throwable;)Ljava/lang/RuntimeException;", "rethrowUnchecked", "Generic unchecked rethrow helper:private static<T extends Throwable>RuntimeException method(Throwable) throws T;the complete body only throws the same parameter cast to T. Preserve the original generic bound,throws signature,private/static modifiers,original Throwable object and null-input failure. No additional operations,allocations,fields or calls. Complete method/signature/parameter bindings reviewed;body SHA256 bfc8b2fb0688c56c9c4fd5c566d5564ac6748cd8834b17718e6a2fb11b59ef56. Naming only;no native or class-name-literal edits.");
// End reviewed audio output and generated helper contracts.

// Reviewed audio utility helper contracts (audio-utility).
method("he", "a", "(ZJ)V", "sleepIgnoringInterrupts", "Call Thread.sleep with the original full long delay slot and catch InterruptedException as originally recovered. Retain pre/post sleep guards and side effects,early returns,recursive calls,arithmetic failures,outer unchecked rethrows and checked-Throwable wrapping. Complete original-body SHA256 83328180a1189190584bc777ed639fc9c646fcd5efcae732b9ccd456cf2082ba. Naming only;preserve full original JVM parameter widths/domains,all operators/constants/diagnostic strings,integer overflow,FP/cast order,shared aliases,partial writes,allocation/call/exception order,and declared modifiers. No class,field,parameter,local,native or class-name-literal changes. Existing meaningful aliases remain unchanged except the one explicitly reviewed Wizard Run correction.");
// End reviewed audio utility helper contracts.

// Reviewed PCM stream override and active-wrapper contracts (pcm-stream).
method("al", "a", "()I", "getSchedulingCost", "Return the original PCM scheduler work-cost value:fixed container/leaf cost or state-dependent activity/effect cost as actually implemented. Retain original integer products,guards,shared/volatile reads and all special return values. Complete original-body SHA256 b92cb3cfcf8924b6e7e9888023d41654ab7f00cd6c2ccbe30e51aed83e99700c. Naming only. Complete original owning/supporting bodies,compiler-bound fields/calls,root constructor/wrapper and selected override families source-reviewed. Preserve all JVM argument widths and domains,operators/constants/diagnostic literals,int overflow,FP/cast order,shared aliases,partial mutations,allocation/call/exception ordering,visibility/modifiers and native/override bindings. No fields,parameters,locals,method bodies or intentional native/class-name-literal edits. Existing meaningful aliases remain unchanged;no whole-game runtime equivalence claim.");
method("ga", "a", "()I", "getSchedulingCost", "Return the original PCM scheduler work-cost value:fixed container/leaf cost or state-dependent activity/effect cost as actually implemented. Retain original integer products,guards,shared/volatile reads and all special return values. Complete original-body SHA256 6f0e51fae88af5d49ca110334f2c79b1d4b778152ba5bb31672e7edf472e73be. Naming only. Complete original owning/supporting bodies,compiler-bound fields/calls,root constructor/wrapper and selected override families source-reviewed. Preserve all JVM argument widths and domains,operators/constants/diagnostic literals,int overflow,FP/cast order,shared aliases,partial mutations,allocation/call/exception ordering,visibility/modifiers and native/override bindings. No fields,parameters,locals,method bodies or intentional native/class-name-literal edits. Existing meaningful aliases remain unchanged;no whole-game runtime equivalence claim.");
method("h", "a", "()I", "getSchedulingCost", "Return the original PCM scheduler work-cost value:fixed container/leaf cost or state-dependent activity/effect cost as actually implemented. Retain original integer products,guards,shared/volatile reads and all special return values. Complete original-body SHA256 a520cd148a505c1285bc362fa4c7d5ba5836d161b68b8db64667086dea18a1b6. Naming only. Complete original owning/supporting bodies,compiler-bound fields/calls,root constructor/wrapper and selected override families source-reviewed. Preserve all JVM argument widths and domains,operators/constants/diagnostic literals,int overflow,FP/cast order,shared aliases,partial mutations,allocation/call/exception ordering,visibility/modifiers and native/override bindings. No fields,parameters,locals,method bodies or intentional native/class-name-literal edits. Existing meaningful aliases remain unchanged;no whole-game runtime equivalence claim.");
method("rc", "a", "()I", "getSchedulingCost", "Return the original PCM scheduler work-cost value:fixed container/leaf cost or state-dependent activity/effect cost as actually implemented. Retain original integer products,guards,shared/volatile reads and all special return values. Complete original-body SHA256 6f0e51fae88af5d49ca110334f2c79b1d4b778152ba5bb31672e7edf472e73be. Naming only. Complete original owning/supporting bodies,compiler-bound fields/calls,root constructor/wrapper and selected override families source-reviewed. Preserve all JVM argument widths and domains,operators/constants/diagnostic literals,int overflow,FP/cast order,shared aliases,partial mutations,allocation/call/exception ordering,visibility/modifiers and native/override bindings. No fields,parameters,locals,method bodies or intentional native/class-name-literal edits. Existing meaningful aliases remain unchanged;no whole-game runtime equivalence claim.");
method("tn", "a", "()I", "getSchedulingCost", "Return the original PCM scheduler work-cost value:fixed container/leaf cost or state-dependent activity/effect cost as actually implemented. Retain original integer products,guards,shared/volatile reads and all special return values. Abstract root contract;original declaration SHA256 0bdcf3983847858f9d979fb5ade735852a918242a6f09ba3d4ebd946c28819b7. Naming only. Complete original owning/supporting bodies,compiler-bound fields/calls,root constructor/wrapper and selected override families source-reviewed. Preserve all JVM argument widths and domains,operators/constants/diagnostic literals,int overflow,FP/cast order,shared aliases,partial mutations,allocation/call/exception ordering,visibility/modifiers and native/override bindings. No fields,parameters,locals,method bodies or intentional native/class-name-literal edits. Existing meaningful aliases remain unchanged;no whole-game runtime equivalence claim.");
method("vk", "a", "()I", "getSchedulingCost", "Return the original PCM scheduler work-cost value:fixed container/leaf cost or state-dependent activity/effect cost as actually implemented. Retain original integer products,guards,shared/volatile reads and all special return values. Complete original-body SHA256 6f0e51fae88af5d49ca110334f2c79b1d4b778152ba5bb31672e7edf472e73be. Naming only. Complete original owning/supporting bodies,compiler-bound fields/calls,root constructor/wrapper and selected override families source-reviewed. Preserve all JVM argument widths and domains,operators/constants/diagnostic literals,int overflow,FP/cast order,shared aliases,partial mutations,allocation/call/exception ordering,visibility/modifiers and native/override bindings. No fields,parameters,locals,method bodies or intentional native/class-name-literal edits. Existing meaningful aliases remain unchanged;no whole-game runtime equivalence claim.");
method("al", "c", "()I", "getSchedulingPriority", "Return the original PCM scheduling priority:default255,child delegation,raw-volume/position/loop attenuation,or effect/global scaling where implemented. Preserve original signed int overflow,division,absolute-value edge case,upper cap and exceptional paths. Complete original-body SHA256 44966dad8f60f174b3433fdad7946b5c76f1763e1344774e9fadfac30ebf3201. Naming only. Complete original owning/supporting bodies,compiler-bound fields/calls,root constructor/wrapper and selected override families source-reviewed. Preserve all JVM argument widths and domains,operators/constants/diagnostic literals,int overflow,FP/cast order,shared aliases,partial mutations,allocation/call/exception ordering,visibility/modifiers and native/override bindings. No fields,parameters,locals,method bodies or intentional native/class-name-literal edits. Existing meaningful aliases remain unchanged;no whole-game runtime equivalence claim.");
method("tn", "c", "()I", "getSchedulingPriority", "Return the original PCM scheduling priority:default255,child delegation,raw-volume/position/loop attenuation,or effect/global scaling where implemented. Preserve original signed int overflow,division,absolute-value edge case,upper cap and exceptional paths. Complete original-body SHA256 38e862bbc9b70ed7e4079a363a35ac1bdb29105f8efbea66e83a494c7397512f. Naming only. Complete original owning/supporting bodies,compiler-bound fields/calls,root constructor/wrapper and selected override families source-reviewed. Preserve all JVM argument widths and domains,operators/constants/diagnostic literals,int overflow,FP/cast order,shared aliases,partial mutations,allocation/call/exception ordering,visibility/modifiers and native/override bindings. No fields,parameters,locals,method bodies or intentional native/class-name-literal edits. Existing meaningful aliases remain unchanged;no whole-game runtime equivalence claim.");
// End reviewed PCM stream override and active-wrapper contracts.

// Reviewed PCM helper and stream type contracts (pcm-support-types).
method("ga", "a", "(BLqq;)Z", "isVoiceInactive", "Return false for a retained live raw stream;for a null voice stream return true while preserving release-dependent unlinking and conditional identity-checked indexed group-slot clearing,including all original guards. Complete original-body SHA256 b592db5b25974df9b65659584cefc3e73f5f414cc9d871b598053c1a5b8eea87. Naming only. Entire original selected bodies and compiler-bound calls/fields were source-reviewed;support/owning PCM contracts and exact game-specific exceptional branches retained. Preserve all JVM widths/domains,original literals/operators,overflow,FP/casts,shared aliases,partial writes,allocation/call/exception order,visibility/modifiers,native and override bindings. No bodies,fields,parameters,locals or intentional native/class-name literals change. Existing meaningful aliases remain unchanged;no whole-game runtime equivalence claim.");
method("rc", "a", "([IILqq;IBI)V", "renderVoiceFrames", "Render the original MIDI voice interval,including retrigger/crossfade boundaries,old/new stream parameter evaluation,offset/ramp/loop setup,old-stream fade/remainder mix and pending mixer queue insertion. Preserve global-dependent factories,phase arithmetic and final render. Complete original-body SHA256 6e547681ad6315f42a643e8b4ff4fac982fd56b3fafbdb23c30c67f1ea74c5a1. Naming only. Entire original selected bodies and compiler-bound calls/fields were source-reviewed;support/owning PCM contracts and exact game-specific exceptional branches retained. Preserve all JVM widths/domains,original literals/operators,overflow,FP/casts,shared aliases,partial writes,allocation/call/exception order,visibility/modifiers,native and override bindings. No bodies,fields,parameters,locals or intentional native/class-name literals change. Existing meaningful aliases remain unchanged;no whole-game runtime equivalence claim.");
method("ga", "a", "(I[IILqq;I)Z", "updateVoice", "Update the retained voice countdown,pitch/portamento,decay/main/release envelopes and raw-stream ramp;on terminal state preserve exact fade/render-or-skip,pending-queue,reset,unlink and indexed-slot cleanup and boolean return. Keep every original global/guard threshold,counter/cursor comparison,FP operation and cast order. Complete original-body SHA256 fb9c4fc88884bffeac5890312c42cccff775de7cf3f08c8a9e4a2c27561032bd. Naming only. Entire original selected bodies and compiler-bound calls/fields were source-reviewed;support/owning PCM contracts and exact game-specific exceptional branches retained. Preserve all JVM widths/domains,original literals/operators,overflow,FP/casts,shared aliases,partial writes,allocation/call/exception order,visibility/modifiers,native and override bindings. No bodies,fields,parameters,locals or intentional native/class-name literals change. Existing meaningful aliases remain unchanged;no whole-game runtime equivalence claim.");
method("rc", "a", "(ILqq;I)V", "skipVoiceFrames", "Advance a MIDI voice without normal output,including bit-four retrigger phase,1048576-period arithmetic,ceil boundary calculation,raw-stream recreation/offset setup/loop state and residual skipping. Preserve captured-global double-factory and guard paths. Complete original-body SHA256 edef8789d14de3477f9d2cea014c42f0438a7a41a625ea6c4e6700028699bc9e. Naming only. Entire original selected bodies and compiler-bound calls/fields were source-reviewed;support/owning PCM contracts and exact game-specific exceptional branches retained. Preserve all JVM widths/domains,original literals/operators,overflow,FP/casts,shared aliases,partial writes,allocation/call/exception order,visibility/modifiers,native and override bindings. No bodies,fields,parameters,locals or intentional native/class-name literals change. Existing meaningful aliases remain unchanged;no whole-game runtime equivalence claim.");
method("bm", "a", "(Lvk;)I", "onScheduledEvent", "Run the scheduled mixer listener callback and return the original next frame delay or negative unschedule result. Preserve the retained virtual dispatch and caller monitor. Concrete tracker callbacks first call their original state updater,conditionally return minus one,and otherwise compute ((sampleRate<<9)+(sampleRate<<7))/(tempo*scale) with original int overflow and division behavior. Original abstract declaration SHA256 43854353344761ac0623ac5f9d327958d3f64af0731b80dd403824cc9f132a52. Naming only. Entire original selected bodies and compiler-bound calls/fields were source-reviewed;support/owning PCM contracts and exact game-specific exceptional branches retained. Preserve all JVM widths/domains,original literals/operators,overflow,FP/casts,shared aliases,partial writes,allocation/call/exception order,visibility/modifiers,native and override bindings. No bodies,fields,parameters,locals or intentional native/class-name literals change. Existing meaningful aliases remain unchanged;no whole-game runtime equivalence claim.");
method("vk", "a", "(Loh;Lbm;)V", "insertListenerByDeadline", "Walk through listeners with deadline less than or equal to the supplied listener until sentinel/first-greater,perform the original node insertion with exact argument order/guard,and reread the head deadline. Complete original-body SHA256 fc7f95f9e33959c143f18672aef23303a5a5d8e588c8072c86f7b4f2ca9f4f7d. Naming only. Entire original selected bodies and compiler-bound calls/fields were source-reviewed;support/owning PCM contracts and exact game-specific exceptional branches retained. Preserve all JVM widths/domains,original literals/operators,overflow,FP/casts,shared aliases,partial writes,allocation/call/exception order,visibility/modifiers,native and override bindings. No bodies,fields,parameters,locals or intentional native/class-name literals change. Existing meaningful aliases remain unchanged;no whole-game runtime equivalence claim.");
// End reviewed PCM helper and stream type contracts.

// Reviewed arithmetic, UI and primary type contracts (math-ui).
method("ts", "a", "(Ljava/applet/Applet;B)V", "openSubscriptionPage", "Build the original subscribe.ws URL relative to the supplied Applet code base,pass it through the original URL adaptation helper and show it in AppletContext target _top. Preserve original checked/unchecked catches,printStackTrace effects,call/allocation order,null inputs and guard behavior. Retain 96/((byteGuard+19)/53) after URL allocation and before AppletContext evaluation,inside original Exception catch. Complete original-body SHA256 4f52833e1bee17b3da267b7eaa80ce42a22ec32cc38ac31feaaac7d0f61efb3f. Naming only;45complete selected method bodies,one selected constructor and341field declarations source-reviewed. Preserve original bodies,literals,full JVM argument widths/domains,guards,overflow,casts,aliases,partial writes,call/allocation/exception order,visibility/modifiers and every native/override binding. Existing meaningful aliases unchanged;native/class-name-literal intentional edit allowlists empty. No whole-game runtime equivalence claim.");
method("js", "a", "(IIB)I", "reverseLowBits", "Reverse the requested low input bits into the retained int accumulator by repeatedly shifting the accumulator left,ORing the low input bit,and shifting input right unsigned until the original full-width count is nonpositive. Preserve negative/zero counts and counts beyond32 without clamping,masking or positive normalization,int overflow,all captured global field reads before the try,exact argument mutation/call/guard/write/exception order and original diagnostic literals with mutated arguments. Naming only;all24complete concrete bodies and28used field declarations source-reviewed;original JVM descriptors,visibility/modifiers,native and override bindings preserved. Existing meaningful aliases and two frozen queued counterparts unchanged;no field/class/literal edits or whole-game runtime equivalence claim. Input parameter index0,count parameter index1. byte guard<3 invokes js.a(-8,21,null,-124,16,false,64,-69) after accumulator initialization before loop. Complete original-body SHA256 a33cddf52589f1f4dc1eec17c713efd5a26f6e7f759be2542ad4183ae71bbdfa.");
// End reviewed arithmetic, UI and primary type contracts.

for (const [original, descriptor, to] of [['f', 'Loh;', 'next'], ['e', 'Loh;', 'previous'], ['b', 'J', 'key']])
  field('oh', original, descriptor, to, node);
field('ob', 'h', '[B', 'payload', 'PacketBuffer byte array indexed by the cursor in every read and write.');
field('ob', 'j', 'I', 'position', 'PacketBuffer cursor advanced by reads and writes.');
field('fs', 't', 'Ljava/lang/String;', 'name', 'AI diagnostics print this as the owner of a star.');
field('ln', 'I', 'Ljava/lang/String;', 'name', 'AI diagnostics print this as the star name.');
field('li', 'f', 'Ljava/lang/String;', 'host', 'ProxySocketConnector writes this as the CONNECT host.');
field('li', 'a', 'I', 'port', 'ProxySocketConnector writes this as the CONNECT port.');

// BEGIN GENERATED
Object.assign(classes, {
  "ap": ["PcmPlayerService", "Owns a PcmStream array and an int mix buffer, with attach and open hooks and a factory taking the dispatcher."],
  "oc": ["JavaSoundAudioOutput", "ap subclass that writes mixed bytes to a javax.sound SourceDataLine through an AudioFormat."],
  "tn": ["PcmStream", "Abstract IntrusiveNode declaring fill, skip and a sibling-stream link for the mixers."],
  "jg": ["AudioService", "Runnable that pumps its ap[] outputs through the PlatformTaskDispatcher until stopped."],
  "vk": ["PcmStreamMixer", "PcmStream that keeps two IntrusiveDeques of child streams and listeners and mixes them synchronously."],
  "bm": ["PcmMixerListener", "IntrusiveNode callback with a delay field that vk invokes at scheduled sample boundaries."],
  "ga": ["MidiPcmStream", "PcmStream that holds a MIDI reader, channel controller arrays and voice tables and sequences notes."],
  "pi": ["MidiFileReader", "Reads track offsets, delta times and running status from MIDI bytes held in a PacketBuffer."],
  "gh": ["MusicTrack", "IntrusiveNode holding the MIDI bytes of a loaded music archive entry plus its patch-usage table."],
  "qq": ["MusicVoice", "IntrusiveNode holding the patch, envelope, sample and stream state of one sounding note."],
  "rc": ["MusicVoiceMixer", "PcmStream that mixes the deque of MusicVoice nodes for one MidiPcmStream."],
  "h": ["MusicCrossfadeStream", "PcmStream holding two MidiPcmStream sequencers and fading between their tracks."],
  "al": ["PcmSampleStream", "PcmStream that steps through a PcmSample with position, rate and volume ramps."],
  "kk": ["PcmSample", "Holds signed sample bytes, rate and loop endpoints plus a ping-pong flag."],
  "pq": ["AbstractPcmSample", "Empty IntrusiveNode base class of PcmSample."],
  "br": ["MusicPatch", "Per-note sample, envelope, pan and pitch arrays decoded from a patch byte array."],
  "kc": ["MusicEnvelope", "Holds loop, attack and decay values with two byte arrays used by MusicPatch."],
  "pk": ["SynthInstrument", "Owns envelopes, a filter and tone tables and renders one voice of a synthesized effect."],
  "pn": ["SoundEnvelope", "Time and value segments read from a PacketBuffer and stepped by fixed-point interpolation."],
  "fh": ["AudioFilter", "Reads filter coefficient tables with a PacketBuffer and a SoundEnvelope and interpolates gain."],
  "dq": ["SynthesizedSoundEffect", "Parses an array of SynthInstrument voices from a PacketBuffer and renders them to a PcmSample."],
  "io": ["SoundCache", "Two archive sources and two hash tables that decode and cache PcmSamples by name or id."],
  "fd": ["VorbisSample", "IntrusiveNode built from packed bytes that decodes Vorbis packets into a PcmSample."],
  "ra": ["RandomAccessCacheFile", "Wraps a RandomAccessFile with tracked position and length for cache reads and writes."],
  "ej": ["BufferedCacheFile", "Buffers reads and writes over a RandomAccessCacheFile with separate read and write windows."],
  "ua": ["SectorCacheStore", "Reads and writes archive data through a data file and an index file of BufferedCacheFile."],
  "rn": ["DiskCacheWorker", "Runnable with a Thread that drains a queue of disk requests."],
  "jc": ["ArchiveRequest", "DualLinkNode request with a completion flag and abstract byte payload and size accessors."],
  "tk": ["NetworkArchiveRequest", "ArchiveRequest that holds a PacketBuffer response and the trailer byte count."],
  "ak": ["DiskArchiveRequest", "ArchiveRequest holding a SectorCacheStore, an operation code and a byte payload."],
  "ar": ["ArchiveNetworkClient", "Abstract archive download client with pending queues, packet buffers and connect hooks."],
  "qc": ["SocketArchiveNetworkClient", "ArchiveNetworkClient implemented over a BufferedSocket."],
  "lc": ["ArchiveSource", "Abstract provider of an ArchiveIndex and per-group byte arrays."],
  "p": ["CachedArchiveSource", "ArchiveSource that stages network and disk requests and caches index and group bytes."],
  "ci": ["ArchiveIndex", "Decodes a versioned index into per-group file counts, ids and name tables."],
  "bc": ["Archive", "Synchronized cache of decoded group and file byte arrays addressed by id or name over an ArchiveSource."],
  "tj": ["ArchiveSourceManager", "Creates CachedArchiveSource objects over an ArchiveNetworkClient and disk worker using RSA keys."],
  "pb": ["PlatformTask", "Request holder with volatile status and result fields filled by PlatformTaskDispatcher."],
  "fk": ["ByteArrayNode", "IntrusiveNode owning a byte array and an int."],
  "mh": ["IsaacRandom", "Two int arrays with shift and xor mixing steps that produce the opcode cipher stream."],
  "sl": ["CipherPacketBuffer", "PacketBuffer subclass that adds an IsaacRandom for opcode encryption."],
  "ea": ["IsaacBackedRandom", "java.util.Random subclass whose next method delegates to an IsaacRandom."],
  "s": ["GzipInflater", "Wraps a java.util.zip.Inflater that decompresses gzip bytes into a PacketBuffer."],
  "er": ["WhirlpoolHasher", "Holds long state arrays and byte buffers for a block transform and digest finalization."],
  "fp": ["FrameTimer", "Abstract timer with reset, sleep-time and update-count methods."],
  "gs": ["NanoFrameTimer", "FrameTimer that keeps a ring of long samples and advances deadlines."],
  "fn": ["MicrosoftDisplayController", "Legacy DirectDraw display-mode enumeration and fullscreen switching."],
  "ic": ["AwtFullscreenController", "AWT GraphicsDevice driver with listmodes, enter and exit methods and a saved DisplayMode."],
  "lj": ["AwtCursorBridge", "Uses an AWT Robot to move the mouse and set a custom or hidden cursor."],
  "pp": ["MicrosoftCursorController", "Win32 Callback subclass that sets cursor position and subclasses the window procedure."],
  "mo": ["MicrosoftDirectSoundInitializer", "Allocates DirectSound cursor and buffer descriptor arrays for the Microsoft JVM."],
  "pm": ["DirectSoundInitializerMarker", "Empty interface implemented only by mo."],
  "eb": ["FullscreenFocusCanvas", "Canvas with a Frame field, focus listener and empty update method."],
  "mc": ["WeightedCacheEntry", "DualLinkNode with an int weight and abstract value and soft-reference accessors."],
  "m": ["StrongCacheEntry", "WeightedCacheEntry that retains its value in a strong Object field."],
  "ol": ["WeightedLruCache", "IterableNodeHashTable plus SecondaryNodeDeque with capacity accounting over WeightedCacheEntry values."],
  "in": ["SecondaryNodeHashTable", "Bucket array of DualLinkNode keyed by long with put and get methods."],
  "ti": ["IntrusiveNodeHashTable", "Power-of-two bucket array of IntrusiveNode keyed by long with put, get and iteration cursor."],
  "db": ["DualLinkDeque", "Sentinel deque of DualLinkNode secondary links with cursor, tail insertion and first removal."],
  "uj": ["PlayerAi", "Interface implemented by TaskAi and ka with per-turn planning and update methods for one player."],
  "mn": ["AiHost", "Interface that km implements and that AI objects call to send chat lines and alliance proposals."],
  "ka": ["StandardAi", "Base AI created by og for personality 3; holds GameState, Player and AiHost and scores stars and territories."],
  "j": ["LegacyAi", "ka subclass created for the two Old personalities with a level argument."],
  "cj": ["TutorialAi", "j subclass that og creates for the Tutorial personality."],
  "sc": ["AggressiveAi", "ka subclass that og creates for the Aggressive personality."],
  "rj": ["RecklessAi", "ka subclass that og creates for the Reckless personality."],
  "hg": ["IsolationistAi", "ka subclass that og creates for the Isolationist personality."],
  "ma": ["DefensiveAi", "ka subclass that og creates for the Defensive personality."],
  "wf": ["AiTask", "IntrusiveNode for one star target with a priority and a cost, kept in TaskAi lists."],
  "ac": ["DefendTask", "AiTask whose messages are worded as DefendTask and which sums enemy fleets next to an owned star."],
  "co": ["GarrisonTask", "AiTask for a star whose garrison TaskAi reports as a star to be garrisoned."],
  "kl": ["AttackTask", "AiTask for an enemy or neutral star next to an AI territory, ranked by resource weights."],
  "km": ["GameSession", "Implements AiHost and owns the GameState, local Player, Ai array, MapView and GameScreen."],
  "kq": ["GameScreen", "Builds the in-game screen from layout ids such as fleets, production, wormholes and zoomtohome."],
  "tr": ["MapView", "ia subclass that draws stars, links, fleets and territories with ArgbSprite sets."],
  "ia": ["MapViewState", "Holds the camera floats, per-star display arrays and replay deques that MapView draws."],
  "l": ["GalaxyMap", "Holds the Star array, the hop-distance matrix, the neighbour lists and a Random for one map."],
  "fo": ["MapGenerator", "Interface with one method that returns a GalaxyMap and may throw jn."],
  "hs": ["StandardMapGenerator", "Places stars on a hex grid and links them; error text mentions hexes and highly-connected systems."],
  "pc": ["DerelictMapGenerator", "hs subclass that qr uses for gametype 3."],
  "vl": ["SolMapGenerator", "hs subclass that qr uses for gametype 1."],
  "vi": ["TutorialMapGenerator", "hs subclass that jg uses to build the tutorial GameState."],
  "rd": ["StandardMapReader", "MapGenerator that reads star links, resources and owners from a PacketBuffer for gametypes 0 and 2."],
  "sh": ["SolMapReader", "MapGenerator that reads star links and resources from a PacketBuffer for gametype 1."],
  "mr": ["DerelictMapReader", "MapGenerator that reads star links and resources from a PacketBuffer for gametype 3."],
  "jj": ["ConquestVictoryChecker", "VictoryChecker that GameState creates for gametype 0, which never wins by points."],
  "ui": ["SolVictoryChecker", "VictoryChecker for gametype 1 that counts turns held on star index 36 and picks the projected winner."],
  "nh": ["PointsVictoryChecker", "VictoryChecker for gametype 2 that ranks players by remaining points over rate."],
  "hp": ["DerelictVictoryChecker", "VictoryChecker for gametype 3 that accumulates a score from stars of kind 2 until 50."],
  "qg": ["TutorialVictoryChecker", "VictoryChecker that GameState creates for gametype -1, used by the tutorial."],
  "k": ["TurnEventLog", "Holds a deque of events that the turn processing appends: moves, placements, projects and eliminations."],
  "qm": ["ProjectUse", "Records a project kind, the using Player and one or two target stars; the AI text calls it ProjectUse."],
  "qa": ["PlacementOrder", "Records a star and a count of unplaced fleets that GameState adds to that star."],
  "cs": ["Wormhole", "Links two stars and counts down a turn timer that GameState decrements each turn."],
  "fi": ["StarLink", "IntrusiveNode holding a destination star and a rounded distance, ordered by that distance."],
  "ag": ["Orderable", "Interface with one compare method taking another ag; fi implements it for sorting by distance."],
  "mg": ["FleetMove", "Holds origin star, destination star, owning Player and ship count for fleets in flight."],
  "hj": ["PlacementEvent", "Event holding owner, star and count that MapViewState adds to the displayed ship counts."],
  "qi": ["StellarBombEvent", "Event holding star, user and destroyed count that MapViewState subtracts from the displayed ship counts."],
  "nr": ["StarAbandonedEvent", "Event holding a star and the dispersal of its ships that MapViewState uses to clear the owner."],
  "rf": ["AllianceExpiredEvent", "Event created with two Players when an alliance countdown reaches zero."],
  "ca": ["PlayerEliminatedEvent", "Event created with a Player when GameState marks it as eliminated."],
  "eg": ["BattleEvent", "Holds the star, participating Players and a list of ne entries for one combat."],
  "ne": ["BattleContribution", "IntrusiveNode holding a Star, a Player and ship counts for one party in a BattleEvent."],
  "vn": ["BattleSnapshot", "IntrusiveNode copying the owner, territory and ship counts of a BattleEvent for replay."],
  "se": ["AchievementProgress", "Holds per-player counters and a boolean row of achievement flags that GameState sets."],
  "vr": ["GameRules", "Holds the boolean options and range limit that GameState reads as field_o."],
  "jd": ["CellVertex", "hs creates four per star at offsets from its position and MapViewState projects them into the star cell polygon."],
  "gl": ["DisplayModeInfo", "Four ints read from a dispatcher result for each display mode."],
  "es": ["StarAnnotation", "IntrusiveNode with a star, a player and a slot index that MapViewState draws next to a star."],
  "bh": ["BoundsRect", "IntrusiveNode with four ints used as a min and max rectangle by MapViewState."],
  "vp": ["TertiaryLinkNode", "DualLinkNode subclass with a third independent link pair."],
  "cn": ["QuaternaryLinkNode", "TertiaryLinkNode subclass with a fourth independent link pair."],
  "el": ["TertiaryNodeList", "List of TertiaryLinkNode that GameState uses for fleets in flight."],
  "wb": ["QuaternaryNodeList", "List of QuaternaryLinkNode used by GameSession."],
  "ko": ["WidgetListener", "Empty marker interface that the widget listener interfaces extend."],
  "bp": ["ButtonListener", "Listener interface with one callback taking a kg widget and four ints."],
  "od": ["TextFieldListener", "Listener interface with two callbacks that take a go text field."],
  "hf": ["HoverListener", "Listener interface called with the widget and a boolean when its hover flag changes."],
  "iq": ["WidgetPainter", "Interface with one paint callback taking a UiWidget and draw offsets."],
  "pj": ["WidgetMetrics", "Interface that returns size and layout values for a UiWidget."],
  "o": ["WidgetTheme", "Implements WidgetPainter and WidgetMetrics and holds a font and colour fields."],
  "i": ["DialPainter", "WidgetPainter that draws the circle, marker and hand of a rp dial."],
  "tf": ["CheckboxPainter", "WidgetPainter that draws the box and crossing lines of a lk checkbox."],
  "tp": ["SliderPainter", "WidgetPainter that draws the track and tick marks of a td slider."],
  "rq": ["LinkPainter", "WidgetPainter that draws underlined link text and a focus rectangle."],
  "rp": ["DialWidget", "kg subclass with step count, marker index and hand index that i paints."],
  "lk": ["CheckboxWidget", "kg subclass whose checked flag tf draws as crossing lines."],
  "td": ["SliderWidget", "kg subclass that tp paints with ticks and a position."],
  "hl": ["ValidationIndicator", "kg subclass holding a ValidationSource and returning its message as tooltip text."],
  "kg": ["FocusableWidget", "UiWidget subclass with enabled and focused flags that notifies ButtonListener and releases focus."],
  "go": ["TextFieldWidget", "kg subclass with caret, selection, clipboard copy and paste and a maximum length."],
  "qs": ["SingleChildWidget", "UiWidget subclass that keeps one child widget in field_z."],
  "tc": ["DialogRoot", "qs subclass holding an IntrusiveDeque of Dialog widgets with an active dialog."],
  "w": ["Dialog", "WidgetContainer subclass with an active flag and a slide animation counter."],
  "gk": ["ValidationSource", "Interface with a message, an empty test, a change notification and a state accessor."],
  "ki": ["ValidatableWidget", "Interface with one method that returns the widget's ValidationSource."],
  "da": ["DebouncedValidator", "ValidationSource that records the change time and waits 350 ms before evaluating."],
  "u": ["ValidationState", "Identity token class whose toString throws; its instances stand for validation states."],
  "ml": ["TextFieldValidator", "DebouncedValidator bound to a go text field and a TextFieldListener."],
  "cc": ["PasswordValidator", "TextFieldValidator that compares the lowercased password with a name text."],
  "ec": ["UsernameAvailabilityValidator", "TextFieldValidator that caches a looked-up availability result per text."],
  "fj": ["MatchingTextValidator", "TextFieldValidator that requires equal text in another field whose own validation is valid."],
  "mb": ["AgeValidator", "TextFieldValidator that accepts a parsed number from 1 to 130."],
  "mf": ["EmailValidator", "TextFieldValidator that parses an email address and checks a matching confirm validator."],
  "um": ["PlayerStats", "Sixteen per-player counters formatted as ints and as strings for the end-of-game table."],
  "fm": ["HuffmanCodec", "Built from a code-length byte array and encodes or decodes text bytes; SPClient loads it from the huffman archive file."],
  "sp": ["WidgetStyle", "Holds five WidgetPainter objects and a font that UiWidget constructors use as defaults."],
  "dm": ["ObjectList", "Growable Object array with a count that grows by ten when it is full."],
  "cm": ["IntHashIndex", "Open-addressing table built from an int array that maps each value to its array index."],
  "vd": ["MenuComponent", "IntrusiveNode with position, size, enabled flags and a child deque; the base of the older menu widget tree."],
  "qh": ["MenuWindow", "MenuComponent that draws a framed window with a title and routes hit tests to its children."],
  "fe": ["MenuButton", "MenuComponent that draws a coloured box with an optional sprite and label."],
  "qk": ["MenuLabel", "MenuComponent that draws one centred string in a colour."],
  "jh": ["ToggleButton", "MenuComponent with a selected flag and two sprite and text states that kq reads as a toggle."],
  "lp": ["MenuList", "MenuComponent that scrolls its children and implements the scroll position callback gj."],
  "gm": ["SoundPlayback", "IntrusiveNode that pairs a PcmSampleStream with a node and is queued when a sound starts."],
  "sb": ["Particle", "IntrusiveNode with float position, velocity and life fields created by PlayerStats for the results screen."],
  "t": ["StarLinkPlanner", "Builds a CandidateLink for every star pair, prunes crossing links and adds the rest as neighbours."],
  "nc": ["CandidateLink", "IntrusiveNode joining two stars with float length and angle fields used by StarLinkPlanner."],
  "r": ["UrlLoader", "Runnable that reads a URL such as countrylist.ws into a PacketBuffer on the PlatformTaskDispatcher; also holds the static exception wrapper."],
  "dp": ["QuickChatPhraseDefinition", "Quick Chat phrase definition: archive group1 decodes text fragments split at dynamic placeholders,automatic response phrase IDs,and parameter type/configuration arrays. Display text joins fragments with ellipses. Full definition,registry and category-menu factory read;previous Category alias reversed the source roles."],
  "si": ["QuickChatCategoryDefinition", "Quick Chat category definition: archive group0 decodes category label,subcategory IDs/shortcut chars,and phrase IDs/shortcut chars. Recursive menu factory follows subcategories and displays phrase definitions. Full definition,registry and factory read;previous Phrase alias reversed the source roles."],
  "jo": ["QuickChatCategoryRegistry", "Caches QuickChatCategoryDefinition si by ID from archive group0,selecting base/extended archive and marking both extended subcategory/phrase IDs. Full registry/definition and recursive menu factory read;previous PhraseRegistry alias reversed the loader role."],
  "re": ["QuickChatPhraseRegistry", "Caches QuickChatPhraseDefinition dp by ID from archive group1,selecting base/extended archive and marking extended automatic response IDs. Full registry/definition and leaf-menu label consumers read;previous CategoryRegistry alias reversed the loader role."],
  "jk": ["MenuContent", "Empty marker interface for the content objects stored in the field_x slot of a MenuWindow."],
  "em": ["ProductionContent", "MenuContent that holds the labels, toggles and list of the production panel that kq reads."],
  "rh": ["ProjectsContent", "MenuContent that holds the label array and list of the projects panel that kq reads."],
  "ad": ["StatusContent", "MenuContent that holds the sprite button and text label of the status line panel."],
  "ph": ["ListContent", "MenuContent that holds the list, close buttons and sprite buttons created for a scrolling list window."],
  "ff": ["SpriteButton", "MenuComponent that draws one Sprite and can replace it."],
  "vb": ["VorbisCodebook", "Reads a Vorbis codebook from the shared bit reader and decodes symbols and vectors."],
  "kn": ["VorbisFloor1", "Reads Vorbis floor type 1 data and renders the floor curve into a float array."],
  "to": ["VorbisResidue", "Reads Vorbis residue parameters and decodes residue vectors into a float array."],
  "fq": ["VorbisMapping", "Small record read by VorbisSample setup after the residues, holding mapping submap arrays."],
  "gf": ["SoftwareRasterizer", "Static int-pixel primitives for clipping, lines, rectangles and circles under shared clip bounds."],
  "ur": ["ScrollBar", "qr subclass built from up and down button panels, a track and a thumb panel with position mapping methods."],
  "ub": ["ScrollPane", "qr subclass that holds a content qr, a ScrollBar and a clipping qr and scrolls the content."],
  "qr": ["AnimatedPanel", "Layout box with a child deque and offsets that ease by a quarter of the remaining distance each tick."],
  "hm": ["PanelNode", "Empty DualLinkNode subclass that AnimatedPanel extends."],
  "qo": ["TextLayout", "Holds an array of TextLayoutLine and answers height, width and character position queries."],
  "ha": ["TextLayoutLine", "Holds the top and bottom y of one wrapped line and the x offset of each character boundary."],
  "la": ["RichTextLayout", "TextLayout that rebuilds its lines from a string, font and width unless the cached inputs are unchanged."],
  "ek": ["ArrayWidgetGroup", "UiWidget that holds its children in a UiWidget array and forwards drawing, input and focus to them."],
  "lb": ["Bzip2Decoder", "Static bzip2 decompressor that reads bits from a shared Bzip2State."],
  "na": ["Bzip2State", "Holds the input and output arrays, bit buffer, block tables and counters for one bzip2 decode."],
  "ps": ["ArrayOperations", "Static block copy and fill helpers for int, byte and Object arrays."],
  "cp": ["CanvasResizeController", "Clamps the requested canvas size to minimum and maximum bounds, recreates the canvas and notifies a listener."],
  "bn": ["CanvasResizeListener", "Interface with one callback taking three ints that CanvasResizeController calls."],
  "bq": ["IndexedSpriteState", "Abstract holder of the six dimension and offset ints of an indexed sprite with two abstract draw methods."],
  "nk": ["IndexedSprite", "IndexedSpriteState subclass holding a palette index byte array and a palette int array."],
  "hb": ["NodeSequence", "Abstract view of a node container with a size method and two traversal methods."],
  "dn": ["DualLinkDequeSequence", "NodeSequence over a DualLinkDeque."],
  "pd": ["TertiaryListSequence", "NodeSequence over a TertiaryNodeList."],
  "un": ["IntrusiveDequeSequence", "NodeSequence over an IntrusiveDeque."],
  "vf": ["QuaternaryListSequence", "NodeSequence over a QuaternaryNodeList."],
  "as": ["FleetVisual", "IntrusiveNode created from a FleetMove that stores the endpoints, owner, count and trail arrays MapView draws."],
  "ms": ["ChatMessage", "Abstract outgoing chat message with an abstract write method and an abstract kind getter."],
  "ee": ["PrivateChatMessage", "ChatMessage that writes a recipient string and a text string; dd.a creates it when a recipient is given and the id is zero."],
  "kp": ["TargetedChatMessage", "ChatMessage holding a long target id and a text string."],
  "ds": ["MessageKind", "Holds one int id and a toString; returned by ChatMessage.getKind."],
});
method("ob", "e", "(B)Ljava/lang/String;", "readMarkedString", "Requires a leading zero byte and then reads bytes up to the next zero as a string.");
method("ob", "a", "(BLjava/lang/String;)V", "writeMarkedString", "Rejects strings containing NUL, writes a zero marker byte and then the string.");
method("ob", "a", "(Ljava/lang/String;B)V", "writeString", "Rejects strings containing NUL, encodes the characters and appends a zero byte.");
method("ob", "c", "(II)V", "patchLengthInt", "Stores the byte count just written big-endian in the four bytes before the data.");
method("ob", "f", "(II)V", "patchLengthShort", "Stores the byte count just written big-endian in the two bytes before the data.");
method("ob", "b", "(IB)V", "patchLengthByte", "Stores the byte count just written in the single byte before the data.");
method("ob", "c", "(IB)V", "writeByte", "Stores the low byte of the argument at the cursor and advances by one.");
method("ob", "a", "(IB)V", "padZerosTo", "Writes zero bytes until the cursor reaches the requested position.");
method("ob", "a", "(II)I", "writeChecksum", "Computes a checksum of the bytes so far and appends it as an int.");
method("ob", "f", "(B)Z", "verifyChecksum", "Backs up four bytes, recomputes the checksum and compares it with the trailing int.");
method("ob", "d", "(B)I", "readSignedSmart", "Reads a one-byte value minus 64 or a two-byte value minus 49152.");
method("ob", "h", "(I)I", "readUnsignedSmart", "Reads a one-byte value or a two-byte value minus 32768 depending on the first byte.");
method("ob", "d", "(Z)I", "readLargeSmart", "Reads a short when the first byte is non-negative, otherwise a masked int.");
method("ob", "g", "(II)V", "writeSmart", "Writes values below 128 as one byte and values below 32768 as a short with the high bit set.");
method("ob", "c", "(Z)I", "readVariableInt", "Accumulates seven bits per byte while the byte is negative.");
method("ob", "a", "(BI)V", "writeVariableInt", "Writes up to five bytes of seven bits each with continuation high bits.");
method("ob", "g", "(I)B", "readSignedByte", "Returns the payload byte at the cursor and advances by one.");
method("ob", "j", "(I)I", "readUnsignedByte", "Returns the payload byte at the cursor masked to 255 and advances by one.");
method("ob", "f", "(I)I", "readUnsignedShort", "Combines two payload bytes big-endian and advances by two.");
method("ob", "k", "(I)I", "readMedium", "Combines three payload bytes big-endian and advances by three.");
method("ob", "a", "(I)I", "readInt", "Combines four payload bytes big-endian and advances by four.");
method("ob", "d", "(I)J", "readLong", "Reads two ints and combines them into a long.");
method("ob", "e", "(II)V", "writeInt", "Writes the second argument as four big-endian bytes.");
method("ob", "d", "(II)V", "writeShort", "Writes the first argument as two big-endian bytes.");
method("ob", "a", "(ZI)V", "writeMedium", "Writes the second argument as three big-endian bytes.");
method("ob", "b", "(IJ)V", "writeLong", "Writes the long as eight big-endian bytes.");
method("ob", "a", "(IJ)V", "writeLong40", "Writes the long as five big-endian bytes after checking the guard constant.");
method("ob", "a", "(BJ)V", "writeLong48", "Writes the long as six big-endian bytes.");
method("ob", "e", "(I)Ljava/lang/String;", "readString", "Reads bytes up to the next zero and builds a string from them.");
method("ob", "i", "(I)Ljava/lang/String;", "readNullableString", "Returns null when the next byte is zero, otherwise reads a string.");
method("ob", "a", "(III[B)V", "readBytes", "Copies a count of payload bytes into the destination array from an offset.");
method("ob", "a", "(II[BI)V", "writeBytes", "Copies a count of bytes from the source array into the payload.");
method("ob", "b", "(BLjava/lang/String;)V", "writePackedName", "Packs up to twenty characters in base 38 into two longs and writes both.");
method("ob", "a", "(I[IBI)V", "xteaDecryptRange", "Runs 32 rounds of inverse XTEA on each 8-byte block between two positions.");
method("ob", "a", "([II)V", "xteaEncryptAll", "Runs 32 rounds of XTEA on each 8-byte block from the start to the cursor.");
method("ob", "a", "(Ljava/math/BigInteger;Ljava/math/BigInteger;B)V", "rsaEncrypt", "Replaces the written bytes by their modular exponentiation and prefixes the length.");
method("pf", "g", "(I)Z", "isEmpty", "Compares the sentinel with its own next link.");
method("pf", "e", "(I)I", "size", "Counts nodes from the sentinel's next link around to the sentinel.");
method("pf", "a", "(I)V", "clear", "Unlinks nodes from the head until only the sentinel remains and resets the cursor.");
method("pf", "a", "(BLoh;)V", "addLast", "Unlinks the node if linked and splices it before the sentinel.");
method("pf", "a", "(Loh;I)V", "addFirst", "Unlinks the node if linked and splices it after the sentinel.");
method("pf", "h", "(I)Loh;", "pollFirst", "Unlinks and returns the node after the sentinel, or null.");
method("pf", "a", "(Z)Loh;", "pollLast", "Unlinks and returns the node before the sentinel, or null.");
method("pf", "d", "(I)Loh;", "startForward", "Returns the first node and stores its next link as the cursor.");
method("pf", "a", "(B)Loh;", "nextForward", "Returns the cursor node and advances it along the next links.");
method("pf", "f", "(I)Loh;", "startReverse", "Returns the last node and stores its previous link as the cursor.");
method("pf", "b", "(I)Loh;", "nextReverse", "Returns the cursor node and moves it along the previous links.");
method("pf", "b", "(Loh;I)Loh;", "startForwardFrom", "Returns the given node or the first one and stores its next link as the cursor.");
method("pf", "a", "(BLpf;)V", "transferAllTo", "Moves every node of this deque to the end of the argument deque.");
method("pf", "a", "(B[Loh;)I", "copyToArray", "Copies the nodes in order into the array and returns their count.");
method("oh", "b", "(B)V", "unlink", "Joins the neighbours of the node and clears both of its links.");
method("oh", "c", "(I)Z", "isLinked", "Returns whether the previous link is set.");
method("df", "a", "(B)Z", "isSecondaryLinked", "Returns whether the secondary previous link is set.");
method("df", "a", "(I)V", "unlinkSecondary", "Joins the secondary neighbours and clears both secondary links.");
method("df", "d", "(B)J", "secondaryKey", "Returns the secondary long key.");
method("df", "a", "(IJ)V", "setSecondaryKey", "Stores the secondary key and throws when the node is still linked.");
method("rm", "a", "(IJ)Loh;", "get", "Walks the bucket selected by the masked key and compares node keys.");
method("rm", "a", "(Loh;ZJ)V", "put", "Unlinks the node and splices it before the bucket sentinel for the masked key.");
method("up", "a", "(Ldf;I)V", "addLast", "Unlinks the node from its secondary links and splices it before the sentinel.");
method("up", "a", "(B)Ldf;", "pollFirst", "Unlinks and returns the first secondary node, or null.");
method("db", "c", "(B)I", "size", "Counts nodes along the secondary links from the sentinel.");
method("db", "a", "(B)Z", "isEmpty", "Compares the sentinel with its own secondary next link.");
method("db", "b", "(B)V", "clear", "Unlinks nodes from the head and resets the cursor.");
method("db", "a", "(Ldf;I)V", "addLast", "Unlinks the node if linked and splices it before the sentinel.");
method("db", "a", "(I)Ldf;", "pollFirst", "Unlinks and returns the first node, or null.");
method("db", "c", "(I)Ldf;", "startForward", "Returns the first node and stores its next link as the cursor.");
method("db", "b", "(I)Ldf;", "nextForward", "Returns the cursor node and advances it.");
method("ln", "e", "(B)V", "sortNeighboursByIndex", "Bubble-sorts the neighbour array by each star's index field.");
method("ln", "a", "(Lln;B)V", "removeNeighbour", "Rebuilds the neighbour array without the argument and removes this star from the argument.");
method("ln", "a", "(BLln;)V", "addNeighbour", "Appends the argument to the neighbour array, creating the array when it is null.");
method("ln", "b", "(Lln;B)Z", "isNeighbour", "Scans the neighbour array for the argument.");
method("sd", "a", "(ILln;)V", "addStar", "Appends the star to the territory's deque.");
method("sd", "h", "(I)Lln;", "nextStar", "Continues the deque traversal started by firstStar.");
method("sd", "j", "(I)Lln;", "firstStar", "Starts a forward traversal of the star deque.");
method("sd", "i", "(I)Lln;", "removeFirstStar", "Polls the first star from the deque.");
method("sd", "e", "(I)Z", "isEmpty", "Tests the star deque for emptiness.");
method("sd", "g", "(I)I", "starCount", "Counts the stars in the deque.");
method("sd", "a", "(Lpf;I)V", "setStars", "Replaces the star deque with the argument.");
method("dc", "a", "(ZLk;I)V", "applyPlacementsAndIncome", "Moves placed fleets to their stars, tops up territory stars, logs placements and adds random resource income.");
method("dc", "a", "(IIZ)V", "setYearNameIndices", "Stores the adjective and noun indices used by the year name.");
method("dc", "a", "(Lln;Lln;I)Z", "isWithinMovementRange", "Compares the range option with the hop distance between two stars.");
method("dc", "b", "(I)V", "recomputePlayerTotals", "Sums territory sizes and garrisons per player and ranks the totals.");
method("dc", "a", "(Lob;Lfs;Z)V", "readMap", "Reads the galaxy map from the packet with uk.a and stores it.");
method("dc", "a", "(B[[Z)V", "buildHostilePairs", "Lists for each candidate the other candidates that are neutral or not allied with it.");
method("dc", "a", "(II)V", "declareWinner", "Marks the game as finished and stores the winning player index.");
method("dc", "a", "(IILk;Lse;)V", "processTurn", "Runs the project, combat, movement, victory and bookkeeping phases and increments the turn number.");
method("dc", "a", "(Lk;ILse;)V", "applyDefensiveNetAndStellarBombProjects", "Applies project kinds 0 and 2, which TaskAi calls Defensive Net and Stellar Bomb, and clears the spent resource track.");
method("dc", "a", "(Lse;IILk;)V", "applyTannhauserAndTerraformProjects", "Applies project kinds 3 and 1, which TaskAi calls Tannhauser and Terraform.");
method("dc", "a", "(ILl;)V", "rebindMap", "Points orders, moves, projects and wormholes at the stars of a replacement map.");
method("dc", "h", "(I)V", "checkVictory", "Asks the VictoryChecker for winners and declares the winner or a draw.");
method("dc", "a", "(ILln;)V", "abandonStar", "Clears owner, garrison and territory of the star.");
method("dc", "a", "(B)Ljava/lang/String;", "getYearName", "Formats the year of the current adjective and noun indices.");
method("dc", "c", "(B)V", "chooseYearName", "Picks a random unused adjective and noun pair for the next year name.");
method("dc", "a", "(ILk;[[ZLse;I)V", "resolveAllStarCombats", "Calls the single-star combat resolution for every star of the map.");
method("dc", "a", "(ILln;Lse;Lk;[[ZB)V", "resolveStarCombat", "Seeds a random from the star and turn, tallies fleets, runs the combat exchanges and assigns the survivors.");
method("dc", "a", "(BLk;Lln;)Z", "tallyShipsAtStar", "Sums garrison and arriving ships per player and reports whether any arrival is hostile.");
method("dc", "d", "(B)[I", "simulateCombat", "Repeatedly picks a random hostile pair and removes one ship from the victim, counting kills per player.");
method("dc", "a", "(Lfs;Lln;I)V", "captureStar", "Assigns the star to a player, grants its resources and merges the territories.");
method("dc", "a", "(IBLob;)V", "readTurnOrders", "Decodes project uses, placements and fleet moves from the packet by opcode ranges.");
method("dc", "g", "(I)V", "clearTurnState", "Creates fresh order lists and empties the fleet lists of every star and the unplaced counters.");
method("dc", "a", "(Lpf;ILpf;Lpf;)V", "restorePendingOrders", "Re-adds fleets, placements and project uses from three deques to the live lists.");
method("dc", "a", "(Lln;BLjava/util/Random;)V", "terraformStar", "Sets all four resources of the star to one and adds two random extra units.");
method("dc", "a", "(Lln;Z)V", "setDefensiveNet", "Stores the flag that the AI messages call a Defensive Net at the star.");
method("dc", "a", "(Lln;ILln;)V", "createTannhauserWormhole", "Links two stars as neighbours, merges their territories and records a timed Wormhole.");
method("dc", "b", "(BLln;)I", "applyStellarBomb", "Halves the garrison of the star, discards its outgoing fleets and returns the lost ships.");
method("dc", "b", "(ILln;)V", "updateTerritoryMembership", "Joins the star to a neighbouring same-owner territory or creates a new one and merges others.");
method("dc", "a", "(ILfs;)V", "addPlayer", "Grows the player arrays and the alliance tables by one and appends the new player.");
method("dc", "a", "(Lk;I)V", "markDefeatedPlayers", "Sets the eliminated bit for players without territories and logs the elimination.");
method("dc", "a", "(ILk;)V", "expireAlliancesAndWormholes", "Counts down alliance timers and wormhole lifetimes and removes expired links.");
method("dc", "a", "(Lfs;B)V", "releasePlayerStars", "Clears owner and territory of every star of the player and empties its territories.");
method("dc", "f", "(I)I", "computeChecksum", "Mixes turn, players, stars, resources and wormholes into one int.");
method("dc", "a", "(Lpf;Lfs;ILpf;Lpf;)Z", "validatePlayerOrders", "Drops orders that are no longer legal for the player and reports whether all were valid.");
method("dc", "a", "(ILsd;)V", "splitTerritory", "Walks the stars of a territory and rebuilds connected components as separate territories.");
method("dc", "a", "(BLln;)V", "detachStarFromTerritory", "Removes the star from its territory and splits or disposes the territory as needed.");
method("dc", "d", "(II)V", "setTurnNumber", "Stores the turn number.");
method("dc", "a", "(Lqb;B)[Lgl;", "queryDisplayModes", "Requests display modes from the dispatcher and copies four ints per mode into DisplayModeInfo.");
method("um", "b", "(B)[I", "statValues", "Returns sixteen ranking values built from the counters.");
method("um", "a", "(I)[Ljava/lang/String;", "statTexts", "Returns sixteen display strings built from the counters.");
method("me", "a", "(Ldc;B)Z", "detectWinners", "Returns true when the game is decided and stores the winning players.");
method("me", "a", "(BLfs;)Z", "isLoser", "Returns true when winners are known and the player is not among them.");
method("me", "a", "(B)[Lfs;", "getWinners", "Returns the stored winners array.");
method("me", "b", "(Z)I", "resultsPanelHeight", "Returns the pixel height of the results list for the checker.");
method("me", "a", "(Lob;B)V", "readScores", "Reads the checker's per-player counters from the packet.");
method("me", "a", "(ILob;)V", "writeScores", "Writes the checker's per-player counters to the packet.");
method("me", "b", "(I)[Lfs;", "projectedWinners", "Returns the players that would win now, or the final winners.");
method("me", "a", "(BLdc;Lkq;)V", "showResults", "Ranks the players and passes them to the game screen's results dialog.");
method("k", "a", "(ILln;Lln;Lfs;)V", "recordTannhauser", "Appends a ProjectUse of kind 3 with two target stars.");
method("k", "a", "(Lln;Lfs;BZILln;)V", "recordFleetMove", "Appends a FleetMove with the destination, owner, count and origin.");
method("k", "a", "(ILfs;Lfs;)V", "recordAllianceExpired", "Appends an AllianceExpiredEvent for two players.");
method("k", "a", "(Lln;I[I[Lln;)V", "recordStarAbandoned", "Appends a StarAbandonedEvent with the ships dispersed to neighbours.");
method("k", "a", "(ILln;Z)V", "recordStarAbandonedWithoutNeighbours", "Appends a StarAbandonedEvent with only a lost-ship count.");
method("k", "a", "(ILln;Lfs;)V", "recordProject", "Appends a ProjectUse of the given kind for a star and player.");
method("k", "a", "(ILln;Lfs;I)V", "recordStellarBomb", "Appends a StellarBombEvent for a star, user and destroyed count.");
method("k", "a", "([ILln;I[Lfs;)Leg;", "recordBattle", "Creates a BattleEvent, appends it and returns it.");
method("k", "a", "(Lfs;Z)V", "recordElimination", "Appends a PlayerEliminatedEvent.");
method("k", "a", "(Lfs;Lln;B)V", "recordTerraform", "Appends a ProjectUse of kind 1.");
method("k", "a", "(ILln;I)V", "recordPlacement", "Appends a PlacementEvent for the star's owner.");
method("kf", "a", "(I)V", "update", "Abstract per-tick hook that the private runUpdate calls after recording the tick time.");
method("kf", "d", "(I)V", "draw", "Abstract per-frame hook that the private runDraw calls after recording the paint time.");
method("kf", "c", "(I)V", "initialise", "Abstract hook that run calls once after creating the canvas and before the main loop.");
method("kf", "a", "(Z)V", "shutdown", "Abstract hook that the termination routine calls before it removes the canvas.");
method("kf", "g", "(I)V", "disposeResources", "Abstract hook that the termination routine calls after it removes the canvas and dispatcher.");
method("kf", "a", "(B)V", "runUpdate", "Records the tick time in a ring of 32, copies the focus flag and calls update.");
method("kf", "c", "(B)V", "runDraw", "Records the paint time, resizes the canvas every fifty frames and calls draw.");
method("kf", "f", "(I)V", "createCanvas", "Replaces the canvas with a new DelegatingCanvas in the container and sets size and location.");
method("kf", "a", "(IZ)V", "terminate", "Runs once under a lock, calls shutdown, removes the canvas, disposes resources and may exit.");
method("kf", "a", "(BLjava/lang/String;)V", "fail", "Shows a failure page for the given reason key such as wrongjava or crash.");
method("kf", "a", "(BIIILjava/lang/String;II)V", "startup", "Stores the canvas size, creates the PlatformTaskDispatcher and starts the run thread.");
method("kf", "e", "(I)V", "closeAudioPlayers", "Closes the two PcmPlayerService outputs when they exist.");
method("tl", "h", "(I)V", "allowOpcode4", "Sets the allowed flag of server opcode 4.");
method("tl", "g", "(B)V", "allowOpcode1", "Sets the allowed flag of server opcode 1.");
method("tl", "h", "(B)V", "allowOpcode2", "Sets the allowed flag of server opcode 2.");
method("tl", "k", "(B)V", "allowOpcode5", "Sets the allowed flag of server opcode 5.");
method("tl", "j", "(I)V", "allowOpcode6", "Sets the allowed flag of server opcode 6.");
method("tl", "d", "(B)V", "allowOpcodes11To13", "Sets the allowed flags of server opcodes 11, 12 and 13.");
method("tl", "b", "(IZ)V", "allowBaseOpcodes", "Sets the allowed flags of opcodes 0, 3, 7, 8, 16, 17 and 18.");
method("tl", "a", "(ZZIZZZZ)V", "allowOpcodeGroups", "Calls the opcode-allowing methods selected by its boolean flags.");
method("tl", "l", "(B)V", "initialiseOpcodeLengths", "Fills the table of fixed and variable packet lengths per opcode.");
method("tl", "a", "(Ljava/lang/String;IB)V", "configureGame", "Passes 480, 640 and the game name to the parameter reader.");
method("tl", "a", "(IIILjava/lang/String;I)V", "readAppletParameters", "Reads gameport1, gameport2, servernum, instanceid and related applet parameters.");
method("tl", "a", "(IIIIZIII)V", "initialiseShell", "Creates the helper frame, input handlers, raster and network settings of the shell.");
method("tl", "i", "(B)I", "serviceConnection", "Returns -1, 0 or 1 for the connection state and starts a reconnect on other results.");
method("uj", "b", "(B)V", "planTurn", "Interface method that TaskAi and StandardAi use to place fleets and use projects for the turn.");
method("uj", "a", "(Z)I", "getPersonality", "TaskAi returns the constant 8 and StandardAi returns its level argument.");
method("uj", "a", "(ZI)V", "setChatEnabled", "Both implementations store the boolean in a chat flag.");
method("uj", "a", "(I)V", "broadcastChat", "Sends a chat phrase kind through the AiHost to every other player.");
method("uj", "a", "(B)V", "updateDiplomacy", "Rates every player against the leader each turn and sends chat or alliance proposals.");
method("ka", "h", "(I)V", "deployDefensiveNet", "Creates the ProjectUse of kind 0 for the Ai's player.");
method("ka", "f", "(I)V", "deployTerraform", "Creates the ProjectUse of kind 1 for the Ai's player.");
method("ka", "b", "(Z)V", "deployStellarBomb", "Creates the ProjectUse of kind 2 for the Ai's player.");
method("ka", "e", "(B)V", "deployTannhauser", "Creates the ProjectUse of kind 3 with two stars for the Ai's player.");
method("hi", "d", "(B)V", "allocateGarrisons", "Gives unplaced fleets to each GarrisonTask star; its error text says the star is to be garrisoned.");
method("hi", "h", "(I)V", "buildGarrisonTasks", "Creates a GarrisonTask for every star of every territory of the player.");
method("hi", "b", "(I)V", "allocateDefenders", "Moves available fleets to each DefendTask star and throws when the defender allocation is not met.");
method("hi", "c", "(I)V", "buildAttackTasks", "Creates an AttackTask for every foreign star that is a neighbour of an owned star.");
method("hi", "e", "(I)V", "buildDefendTasks", "Creates a DefendTask for every owned star flagged as threatened.");
method("hi", "g", "(I)V", "scoreTasks", "Sets the sort key of each DefendTask and AttackTask from its priority, cost and the aggression value.");
method("hi", "b", "(ZI)V", "executeTasks", "Passes each prioritised task to the defend or attack handler and throws for other task types.");
method("hi", "a", "(Lac;ZI)V", "performDefendTask", "Checks that the task's star is in a territory of the player and plans the defence.");
method("hi", "a", "(BLkl;Z)V", "performAttackTask", "Plans the launch of fleets for one AttackTask.");
method("hi", "a", "(IBLln;Lln;)V", "moveFleets", "Throws unless the origin belongs to the player and the move is legal, then orders the fleets.");
method("hi", "c", "(B)V", "placeReservesAtBorders", "Places unplaced fleets on owned stars that border other players, or at the capital when none do.");
method("hi", "a", "(ILln;I)V", "queuePlacement", "Adds to the star's pending garrison and merges with or creates a PlacementOrder.");
method("hi", "i", "(I)V", "markThreatenedStars", "Flags each owned star that has a non-allied foreign neighbour.");
method("hi", "a", "(Lln;I)V", "deployDefensiveNet", "Throws unless the player has the resources, then creates a ProjectUse of kind 0.");
method("hi", "f", "(B)V", "deployTerraform", "Creates the ProjectUse of kind 1 for the best owned star.");
method("hi", "e", "(B)V", "deployTannhauser", "Creates the ProjectUse of kind 3 linking territories; its errors mention the Tannhauser.");
method("hi", "a", "(BLln;)V", "deployStellarBomb", "Throws unless the player has the resources, then creates a ProjectUse of kind 2.");
method("ka", "c", "(Lln;I)I", "starValue", "Adds the star's base value and its four resources weighted by the current need weights.");
method("ka", "a", "(BLln;)I", "hostileNeighbourFleets", "Sums the garrisons of neighbouring stars owned by players who are not allied.");
method("ka", "c", "(ILsd;)V", "computeResourceWeights", "Sets each weight from the territory's stock of that resource relative to its first-ranked one.");
method("ka", "b", "(I)[I", "broadcastPhrases", "Returns the phrase ids that broadcastChat picks from; TaskAi uses a random choice of two ids.");
method("ka", "a", "(ILsd;B)V", "planTerritory", "Plans placements and moves for one territory with a given number of unplaced fleets.");
method("bi", "f", "(II)V", "draw", "Clips against the raster bounds and copies the non-zero pixels to the target.");
method("bi", "c", "(II)V", "drawOpaque", "Clips against the raster bounds and copies every pixel row to the target.");
method("bi", "a", "(III)V", "drawAlpha", "Blends the non-zero pixels over the target with an alpha out of 256.");
method("bi", "d", "(III)V", "drawTinted", "Tints the grey pixels with the red, green and blue of a colour argument.");
method("bi", "e", "(II)V", "drawMultiply", "Multiplies each non-zero pixel with the pixel already in the target.");
method("bi", "e", "(III)V", "drawSilhouette", "Writes one colour for every non-zero pixel.");
method("bi", "d", "(II)V", "drawHalfSize", "Offsets and size are shifted right by one and the kernel averages a 2 by 2 block of source pixels per target pixel.");
method("bi", "g", "(II)V", "drawQuarterSize", "Offsets and size are divided by four and the code averages a 4 by 4 block of source pixels per target pixel.");
method("bi", "d", "()V", "rotate180", "Reverses the whole pixel array and mirrors both offsets.");
method("bi", "b", "()V", "flipVertical", "Swaps the pixel rows from top to bottom and mirrors the vertical offset.");
method("bi", "a", "()V", "flipHorizontal", "Reverses each pixel row and mirrors the horizontal offset.");
method("bi", "f", "()V", "rotate90", "Transposes the pixel array and swaps the width, height and offsets.");
method("bi", "f", "(I)V", "addOutline", "Writes the colour into transparent pixels that touch a non-zero pixel.");
method("bi", "c", "()Lbi;", "flippedCopy", "Returns a new sprite with each row reversed.");
method("bi", "g", "()Lbi;", "copy", "Returns a new sprite with the same size, offsets and pixels.");
method("bi", "e", "()V", "bindAsRenderTarget", "Hands the pixel array and size to the rasterizer as the draw target.");
method("bi", "a", "(IIII)V", "drawRotated", "Converts the position to sixteenths of a pixel and calls drawRotatedAbout with the sprite centre.");
method("bi", "b", "(IIIIII)V", "drawRotatedAbout", "Rotates by a 16-bit angle with sine and cosine around a pivot and scales the result.");
method("bi", "b", "(IIII)V", "drawScaled", "Draws the sprite stretched to the given width and height.");
method("bi", "b", "(IIIII)V", "drawScaledAlpha", "Draws the stretched sprite with an alpha argument.");
method("nq", "c", "(II)V", "setColours", "Stores the text colour and the shadow colour and resets the alpha to 256.");
method("nq", "a", "(III)V", "setColoursAlpha", "Stores the text colour, the shadow colour and an alpha.");
method("nq", "d", "(Ljava/lang/String;IIII)V", "drawString", "Sets the colours and draws the string at the position.");
method("nq", "d", "(Ljava/lang/String;IIIII)V", "drawStringAlpha", "Sets the colours with alpha and draws the string at the position.");
method("nq", "c", "(Ljava/lang/String;IIII)V", "drawCentred", "Sets the colours and draws the string with its centre at the x position.");
method("nq", "a", "(Ljava/lang/String;IIIII)V", "drawCentredAlpha", "Sets the colours with alpha and draws the string centred on the x position.");
method("nq", "b", "(Ljava/lang/String;IIII)V", "drawRightAligned", "Sets the colours and draws the string with its right end at the x position.");
method("nq", "c", "(Ljava/lang/String;IIIII)V", "drawRightAlignedAlpha", "Sets the colours with alpha and draws the string ending at the x position.");
method("nq", "c", "(Ljava/lang/String;)I", "stringWidth", "Sums glyph advances and skips angle-bracket markup tags.");
method("nq", "c", "(Ljava/lang/String;I)I", "maxLineWidth", "Wraps the string to a width and returns the widest line.");
method("nq", "c", "(Ljava/lang/String;II)I", "textHeight", "Wraps the string to a width and multiplies the line count by the line height.");
method("nq", "a", "(Ljava/lang/String;[I[Ljava/lang/String;)I", "wrapText", "Splits the string into lines that fit the given widths and returns the line count.");
method("nq", "a", "(Ljava/lang/String;I)I", "lineCount", "Wraps the string to one width and returns the number of lines.");
method("nq", "a", "(C)I", "charWidth", "Looks up the advance of a character in the width table.");
method("ra", "a", "(III[B)I", "read", "Reads bytes from the RandomAccessFile into the array at an offset and advances the tracked position.");
method("ra", "b", "(I)J", "length", "Returns the length of the underlying file.");
method("ra", "c", "(I)V", "close", "Closes the RandomAccessFile and clears it.");
method("ra", "a", "(JB)V", "seek", "Seeks the file and stores the tracked position.");
method("ra", "a", "([BIBI)V", "write", "Writes bytes unless they would pass the size limit, in which case it writes a byte and throws EOFException.");
method("ej", "a", "(III[B)V", "write", "Copies the bytes into the write window and flushes when the window overflows or moves.");
method("ej", "a", "(I[BBI)V", "read", "Serves bytes from the write window, the read window or the file and refills the read window.");
method("ej", "a", "([BZ)V", "readFully", "Reads exactly the array length from the current position.");
method("ej", "a", "(B)J", "length", "Returns the logical length that includes buffered writes.");
method("ej", "a", "(BJ)V", "seek", "Stores the position and throws IOException when it is negative.");
method("ej", "b", "(B)V", "close", "Flushes the write window and closes the underlying file.");
method("ej", "e", "(I)V", "flushWrites", "Writes the buffered window to the file and merges it into the read window.");
method("ej", "a", "(I)V", "fillReadBuffer", "Seeks the file to the position and reads the read window.");
method("bc", "b", "(B)Z", "isIndexLoaded", "Fetches the ArchiveIndex from the source once and allocates the group caches.");
method("bc", "a", "(B)I", "groupCount", "Returns the number of groups in the index, or -1 when the index is missing.");
method("bc", "c", "(BI)I", "getGroupProgress", "Returns 100 when the group is cached, otherwise the source's progress for it.");
method("bc", "a", "(ILjava/lang/String;)I", "getGroupIdByName", "Looks up the lowercased name in the group name table and validates the id.");
method("bc", "a", "(II)I", "getFileCount", "Returns the number of files of the group.");
method("bc", "a", "(III)[B", "getFile", "Returns the decoded bytes of a file of a group.");
method("bc", "a", "(ZLjava/lang/String;Ljava/lang/String;)[B", "getFileByName", "Looks up the group and file names and returns the file bytes.");
method("bc", "a", "(BLjava/lang/String;Ljava/lang/String;)Z", "containsFile", "Looks up the group name and then the file name inside it.");
method("bc", "a", "(IBLjava/lang/String;)I", "getFileIdByName", "Looks up the lowercased file name in the group's name table and validates it.");
method("bc", "a", "(BI)V", "loadGroup", "Stores the group's bytes from the source, optionally decoded by wq.a.");
method("bc", "d", "(I)I", "getOverallProgress", "Averages the progress of all non-empty groups.");
method("bc", "a", "(I)Z", "preloadAll", "Loads every listed group and returns whether all are cached.");
method("bc", "b", "(BI)Z", "isValidGroup", "Checks the group index against the count and its file count.");
method("bc", "b", "(BII)Z", "isValidFile", "Checks the group and file indices against the index tables.");
method("ap", "a", "([II)V", "mix", "Clears the buffer, fills it from the stream tree and advances the timed stream slots.");
method("ap", "b", "(I)V", "skip", "Advances the stream tree by a number of frames without producing output.");
method("ap", "a", "(Ltn;I)V", "addTimedStream", "Stores the stream in the slot list for its 32-sample time slot.");
method("ap", "e", "()V", "service", "Fills the buffer, writes it and tracks latency under a lock until closed.");
method("ap", "a", "(Ljava/awt/Component;)V", "prepare", "Hook that oc uses to build the AudioFormat and look up mixers.");
method("ap", "a", "(I)V", "openLine", "Hook that opens the output line with a buffer size in frames.");
method("ap", "a", "()I", "queuedFrames", "Hook returning the buffer size minus the free space of the output line.");
method("ap", "b", "()V", "writeBuffer", "Hook that clips the mix buffer to 16 bits and writes it to the line.");
method("ap", "d", "()V", "closeLine", "Hook that closes the output line.");
method("ap", "a", "(Ltn;)V", "setSourceStream", "Stores the root stream under a lock.");
method("ap", "c", "()V", "close", "Removes this player from the shared service, waits for its thread to stop and closes the line.");
method("ap", "a", "(Lqb;Ljava/awt/Component;II)Lap;", "create", "Creates a JavaSoundAudioOutput and registers it with the shared AudioService.");
method("ap", "a", "(IZI)V", "configure", "Validates a sample rate from 8000 to 48000 and stores it with the stereo flag and size.");
method("tn", "a", "([III)V", "render", "Fills the range when the stream is active and otherwise skips it.");
method("tn", "b", "([III)V", "fill", "Abstract: writes mixed samples into the buffer range.");
method("tn", "a", "(I)V", "skip", "Abstract: advances the stream by a number of frames.");
method("tn", "b", "()Ltn;", "firstChild", "Abstract: starts iteration over the child streams.");
method("tn", "d", "()Ltn;", "nextChild", "Abstract: continues iteration over the child streams.");
method("vk", "a", "(Ltn;)V", "addChild", "Adds a child stream to the mixer's child deque under a lock.");
method("vk", "d", "(I)V", "skipChildren", "Calls skip on each child stream.");
method("vk", "c", "([III)V", "fillChildren", "Calls render on each child stream.");
method("vk", "e", "()V", "commitElapsed", "Subtracts the elapsed frames from every listener delay and resets the counter.");
method("vk", "a", "(Lbm;)V", "fireListener", "Unlinks the listener, runs its callback and recomputes the next deadline.");
method("pi", "a", "([B)V", "load", "Stores the MIDI bytes, reads the header and records the start position of each MTrk chunk.");
method("pi", "f", "()Z", "isLoaded", "Returns whether the PacketBuffer still holds a payload.");
method("pi", "d", "()V", "release", "Clears the payload and the per-track arrays.");
method("pi", "c", "()I", "trackCount", "Returns the number of tracks.");
method("pi", "a", "()Z", "isFinished", "Returns true when every track position is negative.");
method("pi", "a", "(J)V", "reset", "Stores the start time and rewinds each track to its first event delta.");
method("pi", "g", "()I", "nextTrack", "Returns the track whose next event time is smallest.");
method("pi", "c", "(I)J", "eventTime", "Converts a tick count to a time using the current tempo.");
method("pi", "b", "(I)V", "seekToTrack", "Sets the cursor to the saved position of a track.");
method("pi", "e", "(I)V", "savePosition", "Saves the cursor as the position of a track.");
method("pi", "d", "(I)V", "advanceTime", "Reads the variable-length delta and adds it to the track's tick counter.");
method("pi", "a", "(I)I", "readEvent", "Reads the next event of a track and returns its status code.");
method("al", "h", "(I)V", "setPosition", "Clamps the position between -1 and the sample length in 1/256 steps and stores it.");
method("al", "g", "()Z", "hasEnded", "Returns whether the position is outside the sample.");
method("al", "e", "()Z", "isRamping", "Returns whether a volume ramp is pending.");
method("al", "c", "(Z)V", "setReverse", "Takes the absolute speed and negates it when the argument is true.");
method("al", "d", "(I)V", "setSpeed", "Stores the speed argument with the sign of the current direction.");
method("al", "f", "()I", "getSpeed", "Returns the absolute value of the speed.");
method("al", "l", "()I", "getPan", "Returns the pan or -1 when it is unset.");
method("al", "e", "(I)V", "setVolume", "Sets the volume and keeps the current pan.");
method("al", "f", "(I)V", "setLoopMode", "Stores the loop mode.");
method("al", "i", "()I", "getVolume", "Returns the volume or 0 when it is unset.");
method("al", "a", "(Lkk;III)Lal;", "create", "Returns a stream for a PcmSample with rate, volume and pan or null when the sample has no data.");
method("al", "a", "(Lkk;II)Lal;", "createScaled", "Returns a stream whose rate and volume are scaled from percent values.");
method("fo", "a", "(B)Ll;", "generate", "Interface method that builds and returns a GalaxyMap.");
method("hs", "a", "(ZLl;)V", "placeStars", "Fills the hex grid with stars and stores them in the map.");
method("hs", "a", "(Ll;I)V", "finishMap", "Lays out the stars, sorts their neighbours and ensures every star has a neighbour array.");
method("hs", "a", "(I)V", "findHexNeighbours", "Stores up to six neighbouring grid cells for each star using odd and even row offsets.");
method("hs", "a", "(Ll;[II)V", "assignStarResources", "Sets all four resources of the listed stars to one and adds two random units.");
method("hs", "a", "(Lln;BLjava/util/Random;)V", "assignRichResources", "Sets all four resources of a star to two and adds two random units.");
method("km", "a", "(Lfs;Ljava/lang/String;B)V", "addChatLine", "Prefixes the player's name, wraps the text to the chat width and adds the lines.");
method("km", "a", "(BLfs;)V", "clearPlayerStars", "Clears owner and territory of every star in the player's territories and unlinks them.");
method("km", "l", "(I)V", "sendOrders", "Writes packet 59 with the turn number and the serialised orders, then clears the order lists.");
method("km", "a", "(Lmg;II)V", "changeMoveSize", "Moves ships between a FleetMove and its origin star and removes the move when it reaches zero.");
method("km", "b", "(I)V", "sendReady", "Sets the local ready bit and writes packet 65.");
method("km", "m", "(I)V", "submitTurn", "Sends pending orders and writes packet 61 with the turn number and checksum, or runs the turn locally.");
method("km", "k", "(I)V", "sendResultAck", "Writes packet 62 with the turn number and clears the waiting flag.");
method("km", "c", "(I)Z", "handleTurnResultPacket", "Handles opcode 66 by reading the turn number, orders and checksum and applying the turn.");
method("km", "a", "(ILfs;)V", "addPlayer", "Adds the player to the GameState and rebuilds the Ai array with one more entry.");
method("km", "a", "(II)V", "cancelProjects", "Removes every queued ProjectUse of the given kind and tells the GameScreen.");
method("km", "a", "(Lfs;B)V", "proposeAlliance", "Sets the alliance bits between the local player and the argument and sends packet 59 when online.");
method("km", "a", "(I)V", "refreshMapView", "Copies star owners, garrisons and territories into the arrays handed to the MapView.");
method("km", "f", "(I)I", "checksumOrders", "Mixes the queued ProjectUse entries into an int checksum.");
method("ia", "a", "(IZI)Lln;", "findStarAt", "Returns the star whose projected cell contains the point.");
method("ia", "a", "(ILln;F)V", "centerOnStar", "Sets the camera target position and zoom to show the star.");
method("ia", "a", "(Lln;I)V", "focusOnStar", "Computes a zoom from the visible bounds and centres the camera on the star.");
method("ia", "c", "(Z)V", "resetCamera", "Clears the focused territory and centres the camera on the middle of the map.");
method("ia", "b", "(I)V", "scrollBackground", "Moves the background sprite in proportion to the camera position.");
method("ia", "b", "(Z)V", "captureStarState", "Copies each star's owner, garrison and territory into the replay arrays.");
method("ia", "a", "(Ll;I)V", "setMap", "Stores the GalaxyMap and resizes the per-star arrays.");
method("ia", "a", "(I)V", "clearReplay", "Empties the annotation and event deques and resets the counters.");
method("ia", "a", "(Lkq;I)V", "setScreen", "Stores the GameScreen.");
method("ia", "a", "(Lsd;I)V", "focusOnTerritory", "Computes a camera target that shows the whole territory.");
method("ia", "a", "(ILpf;Z)V", "beginReplayPhase", "Updates the displayed ship counts and owners for a replay phase from the events.");
method("ia", "e", "(I)V", "endReplay", "Resets the phase and tick and hides the replay controls.");
method("ia", "a", "(IILln;)Z", "isSlotFree", "Returns true when no annotation uses the same star and slot.");
method("ia", "a", "(ILsd;)Lbh;", "territoryBounds", "Computes the min and max projected corner coordinates of a territory.");
method("ia", "a", "(Z)V", "projectStars", "Projects each star and its cell corners to screen coordinates with the camera.");
method("ia", "a", "(Lln;IILfs;)V", "addAnnotation", "Adds a StarAnnotation of a kind in the first free slot of the star.");
method("ia", "a", "(Lfs;Lln;ZI)V", "addCountAnnotation", "Adds a StarAnnotation with a ship count in the first free slot of the star.");
method("ia", "a", "(Lfs;Lln;BLln;)V", "addWormholeAnnotation", "Adds annotations of kind 3 at both ends of a new wormhole.");
method("ia", "a", "([IZ[Lsd;[Lfs;Z)V", "setDisplayState", "Stores the displayed garrisons, territories and owners and copies them when asked.");
method("kq", "f", "(B)Ljava/applet/Applet;", "getHostApplet", "Returns the loader applet when present and otherwise the main applet.");
method("kq", "a", "(Ljava/lang/String;I)Z", "isPanelVisible", "Returns the visible flag of the production or projects panel named by the prefix.");
method("kq", "o", "(I)V", "hidePanels", "Clears the visible flag of the production, projects and related panels.");
method("kq", "a", "(I)V", "buildProjectButtons", "Creates a button for each of the four projects and marks those with five resources as ready.");
method("kq", "a", "(IILjava/lang/String;)V", "showStatusText", "Shows the text on one line or splits it at the middle space when it is wider than 400 pixels.");
method("kq", "d", "(B)I", "getAreaHeight", "Returns 480 or the height of the active layout area.");
method("kq", "i", "(B)V", "disposeWidgets", "Disposes the widgets in the widget deque and clears the panel fields.");
method("kq", "a", "(ZI)Ljava/lang/String;", "formatMinutesSeconds", "Formats a second count as two-digit minutes, a colon and two-digit seconds.");
method("kq", "b", "(B)Lbh;", "getMapBounds", "Returns the rectangle of the map area, reduced by the panels that are open.");
method("kq", "a", "(ILsd;Z)V", "selectTerritory", "Stores the selected territory and updates the production panel entries for it.");
method("tr", "a", "(Lpf;I)V", "tick", "Eases the camera toward its target, reprojects the stars and ages the annotations.");
method("tr", "a", "(I[Lfs;)V", "setPlayers", "Stores the players, allocates the per-player arrays and builds the player sprites.");
method("tr", "j", "(I)V", "buildPlayerSprites", "Creates an ArgbSprite for each player and draws its colour into it.");
method("tr", "d", "(Lln;I)V", "drawProjectIcons", "Draws an icon next to the star for each ProjectUse that targets it.");
method("tr", "c", "(IIB)Lmg;", "findFleetAt", "Returns the FleetMove whose handle or marker lies at the point and sets the handle flags.");
method("km", "a", "(Lln;I)V", "placeUnplacedFleets", "Adds one or up to five unplaced fleets to the star's pending garrison and updates the display arrays.");
method("km", "c", "(B)[I", "shipsPerPlayer", "Sums the garrison of every owned star per player index.");
method("ga", "a", "(Lgh;BZ)V", "playTrack", "Starts the track with the loop flag through startTrack.");
method("ga", "a", "(ZLgh;IZ)V", "startTrack", "Stops the current track, loads the MIDI bytes into the reader and rewinds every track.");
method("ga", "b", "(IZ)V", "stopTrack", "Releases the reader and the current track and resets all channels.");
method("ga", "a", "(BI)V", "resetChannel", "Restores the controller defaults of one channel, or of all sixteen when the index is negative.");
method("ga", "b", "(IB)V", "removeChannelVoices", "Stops and unlinks the sounding voices of a channel, or of all channels when negative.");
method("ga", "h", "(I)Z", "isPlaying", "Returns whether the MIDI reader still holds a track.");
method("ga", "c", "(IZ)V", "setTempoScale", "Stores the tempo scale used to convert samples to ticks.");
method("ga", "a", "(BII)V", "setChannelVolume", "Stores a volume for one channel, or for all sixteen when the index is negative.");
method("ga", "a", "(Lbc;Lgh;IILio;)Z", "preparePatches", "Loads the patch of every instrument the track uses and reports whether all are ready.");
method("ti", "a", "(Loh;IJ)V", "put", "Unlinks the node and splices it into the bucket chosen by the masked key.");
method("ti", "a", "(JI)Loh;", "get", "Walks the bucket of the masked key and returns the first node with an equal key.");
method("ti", "a", "(Z)Loh;", "nextInTraversal", "Returns the next node in bucket order after startTraversal.");
method("ti", "c", "(I)Loh;", "startTraversal", "Resets the bucket counter and returns the first node in bucket order.");
method("in", "a", "(JLdf;Z)V", "put", "Unlinks the node and splices it into the bucket chosen by the masked key.");
method("in", "a", "(IJ)Ldf;", "get", "Stores the key and returns the first node of its bucket with that key.");
method("in", "d", "(B)Ldf;", "getNextWithKey", "Returns the next node in the bucket that has the stored key.");
method("in", "b", "(B)Ldf;", "nextInTraversal", "Returns the next node in bucket order after startTraversal.");
method("in", "c", "(B)Ldf;", "startTraversal", "Resets the bucket counter and returns the first node in bucket order.");
method("er", "b", "(I)V", "reset", "Zeroes the length counters, the buffer and the eight state words.");
method("er", "a", "(BJ[B)V", "update", "Feeds a number of bits from the array into the 64-byte block buffer and hashes full blocks.");
method("er", "a", "(IB[B)V", "finish", "Pads the block with the length, hashes it and writes the eight state words big-endian.");
method("er", "a", "(B)V", "processBlock", "Runs the ten-round transform over the current 64-byte block.");
method("vg", "d", "(B)V", "reapplyBounds", "Calls setBounds with the widget's own y, height, x and width.");
method("vg", "a", "(IIBII)V", "setBounds", "Stores y, height, x and width.");
method("vg", "a", "(Ljava/util/Hashtable;IZLjava/lang/StringBuilder;)V", "appendDescription", "Appends the class name, hash code, position and text of the widget.");
method("vg", "a", "(BLvg;)Z", "focusFirst", "Request focus on first eligible widget:containers traverse retained child order,FocusableWidget checks eligibility,blurs supplied root,sets focus and notifies listener;default/rejected leaf implementations return false. All8complete current bodies and caller windows reviewed;correct former pure-containment alias. Identifier-only: preserve descriptors/modifiers and complete override closure, full primitive domains and int companions, all guards/recursion, literals, array/queue aliases, allocations, RNG/clock/locks, raster state, signed overflow/casts/FP, partial state and call/exception order.");
method("vg", "a", "(BLjava/util/Hashtable;ILjava/lang/StringBuilder;)Ljava/lang/StringBuilder;", "describeTree", "Appends the description of this widget and of its children to the builder.");
method("vg", "a", "(ZILjava/lang/StringBuilder;Ljava/util/Hashtable;)Z", "markVisited", "Records the widget in the table and appends a circular marker when it was already there.");
method("vg", "c", "(Z)Ljava/lang/String;", "getTooltip", "Returns the tooltip string when the hover flag is set.");
method("vg", "f", "(I)Z", "isFocused", "Returns whether the widget has input focus; FocusableWidget returns its focus flag.");
method("vg", "e", "(I)I", "maxLayer", "Returns the highest layer index that drawLayer should be called with.");
method("vg", "a", "(IIII)V", "drawLayer", "Paints layer 0 through the WidgetPainter and lets containers draw their children's layers.");
method("vg", "a", "(IIB)V", "draw", "Calls drawLayer for every layer up to maxLayer and then updates the pointer cursor.");
method("vg", "a", "(ICILvg;)Z", "handleKey", "Handles a key press and returns whether it was consumed.");
method("vg", "a", "(IILvg;B)V", "updateHover", "Tests the pointer against the widget bounds and notifies the HoverListener when the flag changes.");
method("vg", "a", "(IIIII)Z", "containsPoint", "Returns whether a point lies inside the widget bounds shifted by an offset.");
method("vg", "a", "(IIBIIILvg;)Z", "handlePress", "Stores the press state when the point is inside the widget and returns whether it was consumed.");
method("vg", "a", "(IIIIILvg;)V", "handleRelease", "Clears the press state.");
method("vg", "e", "(B)V", "blur", "Empty hook for losing focus; FocusableWidget clears its focus flag and notifies the listener.");
method("qb", "a", "(IILjava/lang/Object;BI)Lpb;", "submit", "Creates a PlatformTask with the kind, argument and two ints, queues it and wakes the worker thread.");
method("qb", "a", "(Z)Z", "isReady", "Returns whether the worker has started and holds its helper object.");
method("qb", "a", "(IILjava/lang/String;)Lpb;", "requestSocket", "Queues a socket task of kind 1 or 22 for a host and port.");
method("qb", "a", "(ZILjava/lang/Runnable;)Lpb;", "requestThread", "Queues task kind 2 that starts a thread for the Runnable.");
method("qb", "a", "(Ljava/net/URL;Z)Lpb;", "requestUrl", "Queues task kind 4 for a URL.");
method("qb", "a", "(I)Lpb;", "requestDisplayModes", "Queues task kind 5 that lists the display modes.");
method("qb", "a", "(Ljava/awt/Frame;B)Lpb;", "requestFrame", "Queues task kind 7 for a Frame.");
method("qb", "a", "([Ljava/lang/Class;Ljava/lang/String;ILjava/lang/Class;)Lpb;", "requestMethod", "Queues task kind 8 that looks up a method by class, name and parameter types.");
method("qb", "a", "(Ljava/lang/Class;BLjava/lang/String;)Lpb;", "requestField", "Queues task kind 9 that looks up a field by class and name.");
method("qb", "b", "(I)V", "shutdown", "Sets the stop flag, wakes the worker and joins it.");
method("l", "b", "(B)V", "computeDistances", "Stores the hop-distance matrix built from the stars' neighbour lists.");
method("l", "a", "(Lfs;Lvr;ILln;)V", "assignHomeStar", "Makes the star the player's home, creating its Territory and the single-star territory.");
method("l", "a", "([Lfs;Lvr;I)V", "assignHomeStars", "Gives each player in turn a star of kind 3 as its home star.");
method("ke", "a", "(II[BI)V", "write", "Copies bytes into the write buffer under a lock and wakes the writer thread.");
method("ke", "b", "(I)V", "close", "Sets the closed flag, wakes the writer thread and closes the socket streams.");
method("ke", "a", "(B)I", "readByte", "Reads one byte from the input stream unless the socket is closed.");
method("ke", "a", "(Z)V", "checkError", "Throws IOException when the writer thread has recorded an error.");
method("ke", "a", "(I)I", "available", "Returns the number of bytes available from the input stream.");
method("ke", "a", "([BIIB)V", "readFully", "Reads a number of bytes into the array and throws EOFException when the stream ends.");
method("li", "a", "(I)Ljava/net/Socket;", "connectDirect", "Opens a Socket to the stored host and port.");
method("li", "b", "(I)Ljava/net/Socket;", "connect", "Opens a Socket to the stored host and port; ProxySocketConnector consults the proxy selector first.");
method("pa", "a", "(ILjava/lang/String;Ljava/lang/String;I)Ljava/net/Socket;", "connectThroughHttpProxy", "Opens a socket to a proxy host and sends an HTTP CONNECT request for the target.");
method("pa", "a", "(ILjava/net/Proxy;)Ljava/net/Socket;", "connectThroughProxy", "Uses a direct connection for DIRECT proxies and an HTTP CONNECT exchange otherwise.");
method("ib", "a", "(Ljava/awt/Component;I)V", "detachFrom", "Abstract: removes the wheel listener from the component.");
method("ib", "a", "(Ljava/awt/Component;Z)V", "attachTo", "Abstract: adds the wheel listener to the component.");
method("ib", "b", "(I)I", "takeRotation", "Abstract: returns the accumulated wheel rotation and resets it.");
method("qd", "a", "(B)V", "bindAsRenderTarget", "Passes the pixel array and size to the rasterizer as the draw target.");
method("qd", "a", "(ILjava/awt/Component;BI)V", "allocate", "Abstract: allocates the pixel array and image for a height, component and width.");
method("qd", "a", "(Ljava/awt/Graphics;IBI)V", "paint", "Abstract: draws the image to the graphics at a position.");
method("fm", "a", "([BII[BII)I", "encode", "Looks up the code and length of each input byte and writes the bits into the output array.");
method("fm", "a", "([B[BIIII)I", "decode", "Walks the code tree bit by bit over the input and writes the decoded bytes.");
method("ol", "a", "(JLjava/lang/Object;B)V", "put", "Stores the value under the key with weight 1 through the private insert.");
method("ol", "a", "(JI)Ljava/lang/Object;", "get", "Looks up the key, drops cleared entries and moves a found entry to the recency queue.");
method("ol", "a", "(Lmc;B)V", "removeEntry", "Unlinks the entry from both structures and returns its weight to the budget.");
method("ol", "a", "(ZJ)V", "remove", "Removes the entry stored under the key.");
method("ol", "a", "(JIILjava/lang/Object;)V", "insert", "Evicts least recent entries until the weight fits, then stores a StrongCacheEntry.");
method("dm", "a", "(ZLjava/lang/Object;)V", "add", "Appends the object and grows the array first when it is full.");
method("dm", "a", "([Ljava/lang/Object;I)V", "copyTo", "Copies the elements from an index to the end into the argument array.");
method("dm", "a", "(I)V", "grow", "Allocates an array ten elements larger and copies the old elements.");
method("cm", "a", "(II)I", "get", "Probes the table for the key and returns the stored index or -1.");
method("vd", "d", "(III)V", "translate", "Adds the offsets to the component and, recursively, to all of its children.");
method("vd", "e", "(I)V", "unlinkChildren", "Unlinks each child node from the child deque.");
method("vd", "a", "(BLvd;)Z", "isOrContains", "Returns true for this component or any descendant equal to the argument.");
method("vd", "c", "(III)Z", "containsPoint", "Tests a point against the component bounds when it is enabled and visible.");
method("vd", "c", "(Z)V", "dispose", "Disposes each child recursively and then unlinks the children.");
method("vd", "a", "(Lvd;I)V", "addChild", "Adds the component to the end of the child deque.");
method("vd", "b", "(BII)Lvd;", "findComponentAt", "Returns this component when the point lies inside it.");
method("vd", "a", "(BII)V", "moveTo", "Translates the component so that its position equals the arguments.");
method("vd", "a", "(ZII)V", "resize", "Stores the new width and height.");
method("jh", "f", "(I)Z", "isSelected", "Returns the selected flag.");
method("jh", "e", "(B)V", "toggle", "Inverts the selected flag.");
method("jh", "d", "(Z)V", "setSelected", "Stores the selected flag.");
method("jh", "g", "(I)V", "select", "Sets the selected flag.");
method("qk", "a", "(BLjava/lang/String;)V", "setText", "Stores the label string.");
method("fe", "a", "(BILjava/lang/String;)V", "setLabel", "Stores the label colour and text.");
method("t", "a", "(ZI)V", "buildLinks", "Creates and prunes candidate links per star and connects the stars that remain.");
method("r", "a", "(Ljava/lang/Throwable;Ljava/lang/String;)Lrg;", "wrapThrowable", "Wraps a Throwable and a context string into a ClientException, used by every catch block.");
method("dp", "a", "(Lob;I)V", "decode", "Reads opcodes until a zero byte and fills the definition fields.");
method("dp", "a", "(IILob;)V", "decodeOpcode", "Reads the data of one opcode into the definition fields.");
method("si", "a", "(Lob;I)V", "decode", "Reads opcodes until a zero byte and fills the definition fields.");
method("si", "a", "(Lob;BI)V", "decodeOpcode", "Reads the data of one opcode into the definition fields.");
method("vb", "a", "()I", "decodeSymbol", "Walks the code tree bit by bit until a leaf and returns the symbol.");
method("vb", "c", "()[F", "decodeVector", "Decodes a symbol and returns its vector of floats.");
method("fd", "d", "(I)F", "unpackFloat", "Converts a packed 32-bit Vorbis float with sign, exponent and mantissa to a float.");
method("fd", "c", "()I", "readBit", "Returns the next bit from the shared bit reader.");
method("fd", "a", "(I)I", "readBits", "Reads a number of bits LSB-first from the shared bit reader.");
method("fd", "b", "([B)V", "readSetup", "Reads the shared block sizes, codebooks, floors, residues and mappings from the setup bytes.");
method("fd", "a", "(Lbc;Ljava/lang/String;Ljava/lang/String;)Lfd;", "load", "Loads the named sample bytes from the archive and builds a VorbisSample.");
method("fd", "e", "(I)[F", "decodePacket", "Decodes one audio packet into a float array.");
method("fd", "a", "([I)Lkk;", "decodeSome", "Decodes packets until a budget is used and returns the finished PcmSample or null.");
method("fd", "b", "()Lkk;", "decodeAll", "Decodes every packet, converts the floats to signed bytes and returns a PcmSample.");
method("pk", "a", "(II)[I", "render", "Renders a number of samples of the instrument using its envelopes and filter and returns the shared int buffer.");
method("pk", "a", "(Lob;)V", "decode", "Reads the pitch, volume and modulation envelopes, the filter and the tone parameters from the packet.");
method("pk", "a", "(III)I", "oscillator", "Returns a square, sine-table, sawtooth or noise sample for a phase, amplitude and waveform.");
method("pn", "a", "(Lob;)V", "readSegments", "Reads a count of time and value pairs.");
method("pn", "a", "(I)I", "step", "Advances the fixed-point envelope by one sample and returns the current value.");
method("pn", "a", "()V", "reset", "Zeroes the segment cursor and counters.");
method("pn", "b", "(Lob;)V", "decode", "Reads the waveform, start and end values and the segments.");
method("fh", "a", "(Lob;Lpn;)V", "decode", "Reads the pole and zero counts and coefficient tables and the modulation envelope.");
method("fh", "a", "(IF)I", "computeCoefficients", "Interpolates the pole and zero tables for a position and fills the shared coefficient arrays.");
method("dq", "a", "()[B", "mixVoices", "Mixes the instrument voices of the effect into a byte array with their delays.");
method("dq", "b", "()Lkk;", "toSample", "Returns a 22050 Hz PcmSample made from the mixed voices and the loop endpoints.");
method("dq", "a", "(Lbc;II)Ldq;", "load", "Loads the effect bytes from an archive and decodes them.");
method("br", "a", "(Lio;[B[II)Z", "loadSamples", "Loads the samples for each key of the patch from the SoundCache and reports whether all are ready.");
method("br", "e", "(I)V", "release", "Clears the sample references.");
method("bg", "a", "(JJ)J", "longXor", "Returns the bitwise xor of two longs.");
method("co", "a", "(JJ)J", "longAnd", "Returns the bitwise and of two longs.");
method("ff", "a", "(JJ)J", "longOr", "Returns the bitwise or of two longs.");
method("we", "a", "(II)I", "intAnd", "Returns the bitwise and of two ints.");
method("nc", "a", "(II)I", "intXor", "Returns the bitwise xor of two ints.");
method("jf", "a", "(III)I", "floorMod", "Returns the remainder of the second argument by the first, shifted into the non-negative range.");
method("al", "d", "(II)I", "rightGain", "Scales a volume by the square root of the pan position for the right channel.");
method("al", "e", "(II)I", "leftGain", "Scales a volume by the square root of the remaining pan range for the left channel.");
method("fh", "a", "(F)F", "pitchToAngle", "Converts an octave offset to a filter angle from a base frequency of 32.7 Hz.");
method("gf", "i", "(IIII)V", "intersectClip", "Narrows each clip edge to the given rectangle and recomputes the clip derivatives.");
method("gf", "d", "(IIII)V", "setClip", "Clamps the rectangle to the raster size and stores it as the clip.");
method("gf", "a", "()V", "resetClip", "Sets the clip to the whole raster.");
method("gf", "b", "([I)V", "restoreClip", "Reads the four clip edges from the array.");
method("gf", "a", "([I)V", "saveClip", "Writes the four clip edges to the array.");
method("gf", "a", "([III)V", "setTarget", "Stores the pixel array and its size and resets the clip.");
method("gf", "b", "()V", "clear", "Fills the whole pixel array with zero.");
method("gf", "a", "(IIII)V", "addVerticalLine", "Adds a colour to each pixel of a vertical run with per-channel saturation.");
method("gf", "j", "(IIII)V", "drawVerticalLine", "Writes a colour into a clipped vertical run.");
method("gf", "f", "(IIII)V", "drawHorizontalLine", "Writes a colour into a clipped horizontal run.");
method("gf", "e", "(IIIII)V", "drawVerticalLineAlpha", "Blends a colour into a clipped vertical run with an alpha.");
method("gf", "f", "(IIIII)V", "drawHorizontalLineAlpha", "Blends a colour into a clipped horizontal run with an alpha.");
method("gf", "h", "(IIII)V", "clearRect", "Fills a clipped rectangle with zero.");
method("gf", "e", "(IIII)V", "desaturateRect", "Replaces each pixel of a clipped rectangle by a grey from its channels.");
method("gf", "d", "(IIIII)V", "fillRect", "Fills a clipped rectangle with a colour.");
method("gf", "b", "(IIIII)V", "drawRect", "Draws the four edges of a rectangle with horizontal and vertical lines.");
method("gf", "d", "(IIIIII)V", "drawRectAlpha", "Draws the four edges of a rectangle blended with an alpha.");
method("gf", "c", "(IIIIII)V", "fillRectAlpha", "Blends a colour into a clipped rectangle with an alpha.");
method("gf", "f", "(IIIIII)V", "drawRoundedRect", "Draws a rectangle outline with a corner radius, or a plain rectangle when it is zero.");
method("gf", "a", "(IIIIII)V", "fillRoundedRect", "Fills a rectangle with a corner radius, or a plain rectangle when it is zero.");
method("gf", "a", "(IIIIIII)V", "fillRoundedRectAlpha", "Fills a rounded rectangle with an alpha, using simpler paths for 256 or radius zero.");
method("gf", "b", "(IIIIIII)V", "fillRoundedRectGradient", "Fills a rounded rectangle with a vertical gradient between two colours.");
method("gf", "c", "(IIIII)V", "fillCircleAlpha", "Blends a colour into a clipped filled circle with an alpha.");
method("gf", "g", "(IIII)V", "fillCircle", "Fills a clipped circle with a colour using horizontal spans.");
method("gf", "b", "(IIII)V", "drawCircle", "Plots the pixels of a circle outline using eight-way symmetry.");
method("gf", "g", "(IIIII)V", "drawLine", "Draws a line including its end points, using the run helpers when it is horizontal or vertical.");
method("gf", "h", "(IIIIII)V", "drawLineAlpha", "Draws a line including its end points, blended with an alpha.");
method("gf", "g", "(IIIIII)V", "drawLineAlphaExclusive", "Draws a line without its last point, blended with an alpha.");
method("gf", "c", "(IIII)V", "blendPixel", "Blends a colour into one clipped pixel with an alpha.");
method("gf", "a", "(III)V", "setPixel", "Writes a colour into one pixel.");
method("gf", "a", "(IIIII)V", "drawFadingBorder", "Draws four nested edges whose alpha falls by 32 per step.");
method("gf", "i", "(IIIIII)V", "fillRectGradient", "Fills a clipped rectangle with a vertical gradient between two colours.");
method("ef", "a", "(II)I", "roundUpToMultipleOfEight", "Rounds the first argument up to the next multiple of eight.");
method("eo", "a", "(II)Z", "isPowerOfTwo", "Returns whether the argument has at most one bit set.");
method("js", "a", "(IB)I", "nextPowerOfTwo", "Smears the highest set bit of the argument minus one downward and adds one.");
method("lc", "a", "(II)I", "bitCount", "Counts the set bits of an int with the parallel reduction.");
method("ee", "a", "(II)I", "intOr", "Returns the bitwise or of two ints.");
method("ll", "a", "(Ljava/applet/Applet;Ljava/lang/String;B)V", "evalJavaScript", "Evaluates a script string in the browser window of the applet.");
method("ll", "a", "(Ljava/lang/String;Ljava/applet/Applet;B)Ljava/lang/Object;", "callJavaScript", "Calls a named browser function without arguments and returns its result.");
method("ll", "a", "(Ljava/applet/Applet;Ljava/lang/String;[Ljava/lang/Object;I)Ljava/lang/Object;", "callJavaScriptWithArguments", "Calls a named browser function with an argument array and returns its result.");
method("jb", "a", "(BJ)V", "sleep", "Sleeps for the given number of milliseconds, splitting multiples of ten into two sleeps.");
method("hk", "a", "(IB)V", "setTargetFrameRate", "Stores the nanoseconds per frame for the given frames per second.");
method("tj", "a", "(I)I", "getTargetFrameRate", "Returns the frames per second from the stored nanoseconds per frame.");
method("lr", "a", "(B)I", "nextRandomInt", "Returns the next int from the shared Random.");
method("gh", "a", "(Lbc;Ljava/lang/String;Ljava/lang/String;)Lgh;", "load", "Loads the named music bytes from the archive and wraps them in a MusicTrack.");
method("cn", "a", "(BII)I", "floorDiv", "Divides rounding toward negative infinity.");
method("db", "a", "(II)I", "highestOneBit", "Returns the highest set bit of the argument.");
method("dk", "a", "(BC)Z", "isDigit", "Returns whether the character lies between 0 and 9.");
method("tc", "a", "(CI)Z", "isNameSeparator", "Returns true for space, no-break space, underscore and hyphen.");
method("sn", "a", "(CB)Ljava/lang/String;", "charToString", "Returns String.valueOf of the character.");
method("ad", "a", "(CII)Ljava/lang/String;", "repeatChar", "Builds a string of a character repeated a number of times.");
method("nf", "a", "(Ljava/lang/String;Ljava/lang/String;BLjava/lang/String;)Ljava/lang/String;", "replaceAll", "Replaces every occurrence of the first string in the second with the fourth.");
method("aj", "a", "(Ljava/lang/String;Z)V", "printError", "Prints Error and the text with escapes to the console.");
method("vn", "e", "(I)I", "getCurrentYear", "Returns the current year from a Date.");
method("pr", "a", "(I)J", "currentTimeMillis", "Returns a non-decreasing millisecond clock value under a lock.");
method("ui", "a", "(IIII)I", "blendColours", "Blends two RGB colours by a weight.");
method("ak", "a", "([II[Ljava/lang/Object;)V", "sortParallel", "Sorts the keys with a quicksort that moves the values with them.");
method("wm", "a", "(IBI)D", "smoothStep", "Evaluates x squared times three n minus two x over n cubed.");
method("vb", "a", "(II)I", "floorRoot", "Returns the largest integer whose power does not exceed the value.");
method("nr", "a", "(I)Ljava/awt/Container;", "getAppletContainer", "Returns the frame container or the main applet.");
method("go", "k", "(B)V", "deleteSelection", "Removes the selected range from the text and collapses the caret.");
method("go", "h", "(I)V", "copyToClipboard", "Copies the selected text to the system clipboard.");
method("go", "h", "(B)V", "cutSelection", "Copies the selection to the clipboard and then deletes it.");
method("go", "m", "(B)V", "pasteFromClipboard", "Reads the clipboard string and inserts it at the caret.");
method("go", "a", "(BLjava/lang/String;)V", "insertText", "Replaces the selection by the string, truncated to the maximum length.");
method("go", "e", "(Z)V", "clear", "Empties the text, resets the caret and notifies the listener.");
method("go", "l", "(B)Ljava/lang/String;", "getSelectedText", "Returns the substring between the caret and the selection anchor.");
method("go", "a", "(ILjava/lang/String;Z)V", "setText", "Stores the text, treating null as empty, and moves the caret to the end.");
method("go", "i", "(I)V", "notifyTextChanged", "Calls the TextFieldListener when the listener is one.");
method("go", "a", "(II)V", "moveCaret", "Moves the caret and collapses the selection unless shift is held.");
method("go", "a", "(I)I", "findNextWordBoundary", "Scans right from the caret for the next word boundary.");
method("go", "g", "(B)I", "findPreviousWordBoundary", "Scans left from the caret for the previous word boundary.");
method("kg", "a", "(IIIB)V", "fireAction", "Calls the ButtonListener of the widget with its position when the listener is a ButtonListener.");
method("bi", "a", "([I[IIIIIIIII)V", "blitTintedRows", "Row kernel that tints grey pixels with a colour and skips zero pixels.");
method("bi", "a", "([I[IIIIIIII)V", "blitRows", "Row kernel that copies non-zero pixels, four at a time.");
method("bi", "a", "(I[I[IIIIIIII)V", "blitMultiplyRows", "Row kernel that multiplies each non-zero pixel with the target pixel.");
method("bi", "b", "([I[IIIIIIIII)V", "blitAlphaRows", "Row kernel that blends non-zero pixels over the target with an alpha.");
method("bi", "a", "([I[IIIIIII)V", "copyRows", "Row kernel that copies every pixel of each row.");
method("bi", "b", "([I[IIIIIIII)V", "blitSilhouetteRows", "Row kernel that writes one colour for each non-zero pixel.");
method("bi", "a", "([IIIIIIII)V", "blitHalfSizeRows", "Row kernel that averages a 2 by 2 block of source pixels per target pixel, using the target for transparent ones.");
method("qr", "a", "(ILqr;)V", "addChild", "Creates the child deque when needed and appends the child.");
method("qr", "a", "(ILqr;Lqr;B)V", "layoutAfter", "Positions the child after a previous sibling, or at zero when the sibling is null.");
method("qr", "b", "(ZI)V", "drawFullRaster", "Draws the panel and its children over the whole raster bounds.");
method("qr", "a", "(IZZI)V", "layoutChildren", "Computes the offsets and sizes of the children from their own sizes.");
method("qr", "e", "(B)V", "markDirty", "Sets the dirty flag on each child recursively.");
method("qr", "a", "(Lqr;Z)V", "copyFrom", "Copies the text, sprites and options of another panel that are set.");
method("qr", "a", "(IIBII)V", "setTarget", "Stores the target offsets and clears the easing state.");
method("qr", "a", "(IB)I", "measureWidth", "Measures the widest text or sprite of the panel limited by a width.");
method("qr", "e", "(Z)I", "measureWidthUnbounded", "Measures the panel width with no limit.");
method("pj", "a", "(Lvg;Z)Lqo;", "getTextLayout", "Returns the cached qo text layout of the widget, creating it when missing.");
method("pj", "a", "(IIILvg;ZI)I", "getCharacterIndexAt", "Returns the character index of the widget text nearest to a point.");
method("pj", "a", "(ZLvg;)I", "getTextHeight", "Return layout height plus vertical padding,as proved by TextLayout.getHeight and UiWidget height assignment. Correct reversed width/height alias;preserve boolean forwarding,layout refresh,padding arithmetic and exception/call order. Identifier-only: preserve descriptors/modifiers and override closure, full primitive domains and int companions, guards/recursion, literals, aliases, allocations, RNG/clock/locks, raster state, integer overflow/casts/FP, partial state and call/exception order.");
method("pj", "a", "(ILvg;)I", "getInnerWidth", "Returns the widget width minus the horizontal padding.");
method("pj", "a", "(Z)I", "getLineHeight", "Returns the font ascent plus descent.");
method("pj", "a", "(IIIIILvg;)V", "drawSelection", "Fills the selected character range of the widget text.");
method("pj", "b", "(ILvg;I)I", "getTextX", "Returns the x origin of the text inside the widget.");
method("pj", "a", "(BLvg;)I", "getTextWidth", "Return layout maximum line width plus horizontal padding,as proved by TextLayout.getMaxLineWidth and UiWidget width assignment. Correct reversed width/height alias;preserve byte guard,layout refresh,late static clear and arithmetic/call order. Identifier-only: preserve descriptors/modifiers and override closure, full primitive domains and int companions, guards/recursion, literals, aliases, allocations, RNG/clock/locks, raster state, integer overflow/casts/FP, partial state and call/exception order.");
method("pj", "a", "(IIIILvg;)V", "drawCaret", "Draws the caret of a focused widget at a character index.");
method("pj", "a", "(ILvg;I)I", "getTextY", "Returns the y origin of the text inside the widget.");
method("qo", "a", "(BI)I", "getLineIndexOfCharacter", "Walks the lines subtracting their lengths until the character index falls inside one.");
method("qo", "b", "(I)I", "getHeight", "Returns the bottom of the last line minus the top of the first line.");
method("qo", "c", "(I)I", "getMaxLineWidth", "Returns the largest line width.");
method("ha", "a", "(ZI)I", "getCharacterIndexAtX", "Returns the index of the character boundary nearest to an x position.");
method("ha", "b", "(I)I", "getWidth", "Returns the offset of the last character boundary.");
method("la", "a", "(ILjava/lang/String;ILnq;I)V", "layoutSingleLine", "Builds one line for the string with the font, unless the cached inputs are unchanged.");
method("la", "a", "(ILnq;Ljava/lang/String;B)Lha;", "createLine", "Creates a TextLayoutLine sized from the font and the string length and stores it as the only line.");
method("ke", "b", "(B)V", "clearStatics", "Assigns null to 6 static fields of the class.");
method("df", "d", "(I)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("dc", "e", "(B)V", "clearStatics", "Assigns null to 6 static fields of the class.");
method("pf", "c", "(I)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("on", "b", "(I)V", "clearStatics", "Assigns null to 7 static fields of the class.");
method("rm", "a", "(I)V", "clearStatics", "Assigns null to 6 static fields of the class.");
method("ib", "a", "(I)V", "clearStatics", "Assigns null to 6 static fields of the class.");
method("fl", "b", "(I)V", "clearStatics", "Assigns null to 2 static fields of the class.");
method("ob", "a", "(B)V", "clearStatics", "Assigns null to 2 static fields of the class.");
method("pa", "d", "(I)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("up", "a", "(I)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("ShatteredPlansClient", "m", "(B)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("li", "a", "(B)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("ln", "e", "(I)V", "clearStatics", "Assigns null to 9 static fields of the class.");
method("hi", "f", "(I)V", "clearStatics", "Assigns null to 4 static fields of the class.");
method("sd", "f", "(I)V", "clearStatics", "Assigns null to 2 static fields of the class.");
method("vg", "d", "(I)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("me", "a", "(Z)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("a", "a", "(B)V", "clearStatics", "Assigns null to 2 static fields of the class.");
method("aa", "a", "(B)V", "clearStatics", "Assigns null to 4 static fields of the class.");
method("ab", "a", "(B)V", "clearStatics", "Assigns null to 8 static fields of the class.");
method("ac", "e", "(I)V", "clearStatics", "Assigns null to 7 static fields of the class.");
method("ad", "a", "(I)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("ah", "i", "(I)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("ai", "a", "(B)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("ak", "h", "(I)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("am", "g", "(I)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("an", "b", "(Z)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("ap", "f", "()V", "clearStatics", "Assigns null to 1 static field of the class.");
method("aq", "a", "(B)V", "clearStatics", "Assigns null to 6 static fields of the class.");
method("as", "a", "(I)V", "clearStatics", "Assigns null to 8 static fields of the class.");
method("bb", "b", "(B)V", "clearStatics", "Assigns null to 2 static fields of the class.");
method("bc", "b", "(I)V", "clearStatics", "Assigns null to 7 static fields of the class.");
method("bd", "h", "(I)V", "clearStatics", "Assigns null to 10 static fields of the class.");
method("be", "a", "(B)V", "clearStatics", "Assigns null to 2 static fields of the class.");
method("bf", "a", "(B)V", "clearStatics", "Assigns null to 8 static fields of the class.");
method("bg", "a", "(I)V", "clearStatics", "Assigns null to 9 static fields of the class.");
method("bh", "a", "(I)V", "clearStatics", "Assigns null to 8 static fields of the class.");
method("bj", "a", "(I)V", "clearStatics", "Assigns null to 6 static fields of the class.");
method("bo", "p", "(I)V", "clearStatics", "Assigns null to 2 static fields of the class.");
method("bq", "b", "(I)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("br", "d", "(I)V", "clearStatics", "Assigns null to 2 static fields of the class.");
method("bs", "a", "(I)V", "clearStatics", "Assigns null to 2 static fields of the class.");
method("c", "b", "()V", "clearStatics", "Assigns null to 1 static field of the class.");
method("ca", "a", "(I)V", "clearStatics", "Assigns null to 2 static fields of the class.");
method("cc", "d", "(I)V", "clearStatics", "Assigns null to 2 static fields of the class.");
method("ce", "b", "(Z)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("cf", "a", "(I)V", "clearStatics", "Assigns null to 4 static fields of the class.");
method("ch", "b", "(B)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("ci", "a", "(Z)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("cj", "c", "(Z)V", "clearStatics", "Assigns null to 4 static fields of the class.");
method("ck", "a", "(I)V", "clearStatics", "Assigns null to 6 static fields of the class.");
method("cl", "a", "(I)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("cm", "a", "(B)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("cn", "e", "(Z)V", "clearStatics", "Assigns null to 1 static field of the class.");
method("cp", "b", "(Z)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("cq", "a", "(B)V", "clearStatics", "Assigns null to 2 static fields of the class.");
method("cr", "a", "(B)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("cs", "a", "(I)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("d", "a", "(I)V", "clearStatics", "Assigns null to 4 static fields of the class.");
method("da", "b", "(B)V", "clearStatics", "Assigns null to 6 static fields of the class.");
method("db", "d", "(I)V", "clearStatics", "Assigns null to 2 static fields of the class.");
method("dd", "a", "(I)V", "clearStatics", "Assigns null to 1 static field of the class.");
method("dg", "f", "(B)V", "clearStatics", "Assigns null to 1 static field of the class.");
method("dh", "a", "(B)V", "clearStatics", "Assigns null to 4 static fields of the class.");
method("di", "c", "(Z)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("dk", "a", "(B)V", "clearStatics", "Assigns null to 7 static fields of the class.");
method("dm", "a", "(Z)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("dn", "d", "(B)V", "clearStatics", "Assigns null to 9 static fields of the class.");
method("dp", "f", "(B)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("ds", "a", "(Z)V", "clearStatics", "Assigns null to 4 static fields of the class.");
method("ea", "a", "(B)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("eb", "b", "(I)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("ec", "b", "(Z)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("eg", "a", "(I)V", "clearStatics", "Assigns null to 6 static fields of the class.");
method("eh", "i", "(I)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("ek", "a", "(I)V", "clearStatics", "Assigns null to 8 static fields of the class.");
method("em", "a", "(I)V", "clearStatics", "Assigns null to 4 static fields of the class.");
method("eo", "h", "(B)V", "clearStatics", "Assigns null to 8 static fields of the class.");
method("eq", "a", "(B)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("er", "a", "(I)V", "clearStatics", "Assigns null to 6 static fields of the class.");
method("es", "a", "(I)V", "clearStatics", "Assigns null to 2 static fields of the class.");
method("fa", "l", "(I)V", "clearStatics", "Assigns null to 7 static fields of the class.");
method("fb", "h", "(I)V", "clearStatics", "Assigns null to 8 static fields of the class.");
method("fc", "a", "(B)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("fd", "a", "()V", "clearStatics", "Assigns null to 16 static fields of the class.");
method("fe", "g", "(I)V", "clearStatics", "Assigns null to 9 static fields of the class.");
method("ff", "e", "(B)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("fg", "b", "(I)V", "clearStatics", "Assigns null to 4 static fields of the class.");
method("fh", "a", "()V", "clearStatics", "Assigns null to 2 static fields of the class.");
method("fi", "a", "(I)V", "clearStatics", "Assigns null to 4 static fields of the class.");
method("fj", "d", "(I)V", "clearStatics", "Assigns null to 6 static fields of the class.");
method("fm", "a", "(I)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("fp", "a", "(B)V", "clearStatics", "Assigns null to 2 static fields of the class.");
method("fr", "i", "(I)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("ga", "d", "(I)V", "clearStatics", "Assigns null to 4 static fields of the class.");
method("gb", "a", "(B)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("gd", "b", "(I)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("gf", "c", "()V", "clearStatics", "Assigns null to 6 static fields of the class.");
method("gg", "a", "(I)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("gi", "a", "(I)V", "clearStatics", "Assigns null to 2 static fields of the class.");
method("gm", "a", "(B)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("gn", "b", "(Z)V", "clearStatics", "Assigns null to 6 static fields of the class.");
method("go", "k", "(I)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("gp", "a", "(B)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("gq", "a", "(I)V", "clearStatics", "Assigns null to 4 static fields of the class.");
method("gr", "a", "(I)V", "clearStatics", "Assigns null to 2 static fields of the class.");
method("gs", "b", "(B)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("h", "d", "(I)V", "clearStatics", "Assigns null to 6 static fields of the class.");
method("ha", "a", "(I)V", "clearStatics", "Assigns null to 4 static fields of the class.");
method("hb", "c", "(B)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("hc", "a", "(B)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("hd", "a", "(B)V", "clearStatics", "Assigns null to 10 static fields of the class.");
method("he", "a", "(I)V", "clearStatics", "Assigns null to 9 static fields of the class.");
method("hg", "c", "(Z)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("hj", "a", "(B)V", "clearStatics", "Assigns null to 4 static fields of the class.");
method("hk", "p", "(I)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("hl", "a", "(B)V", "clearStatics", "Assigns null to 7 static fields of the class.");
method("hm", "d", "(Z)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("hp", "b", "(B)V", "clearStatics", "Assigns null to 4 static fields of the class.");
method("hq", "a", "(I)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("hr", "a", "(I)V", "clearStatics", "Assigns null to 13 static fields of the class.");
method("hs", "b", "(I)V", "clearStatics", "Assigns null to 4 static fields of the class.");
method("i", "b", "(I)V", "clearStatics", "Assigns null to 6 static fields of the class.");
method("ia", "c", "(I)V", "clearStatics", "Assigns null to 2 static fields of the class.");
method("id", "a", "(B)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("ih", "a", "(I)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("ij", "a", "(B)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("im", "a", "(I)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("in", "a", "(Z)V", "clearStatics", "Assigns null to 7 static fields of the class.");
method("io", "a", "(B)V", "clearStatics", "Assigns null to 2 static fields of the class.");
method("j", "i", "(I)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("ja", "d", "(B)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("jb", "a", "(I)V", "clearStatics", "Assigns null to 4 static fields of the class.");
method("jc", "g", "(I)V", "clearStatics", "Assigns null to 1 static field of the class.");
method("jd", "a", "(I)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("ji", "g", "(B)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("jj", "c", "(I)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("jl", "o", "(I)V", "clearStatics", "Assigns null to 6 static fields of the class.");
method("jm", "d", "(I)V", "clearStatics", "Assigns null to 4 static fields of the class.");
method("jo", "a", "(Z)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("jr", "a", "(I)V", "clearStatics", "Assigns null to 2 static fields of the class.");
method("js", "c", "(B)V", "clearStatics", "Assigns null to 6 static fields of the class.");
method("k", "a", "(I)V", "clearStatics", "Assigns null to 8 static fields of the class.");
method("ka", "d", "(B)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("kb", "d", "(Z)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("kd", "a", "(I)V", "clearStatics", "Assigns null to 2 static fields of the class.");
method("kg", "d", "(Z)V", "clearStatics", "Assigns null to 1 static field of the class.");
method("kh", "g", "(I)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("kl", "d", "(I)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("kn", "a", "()V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("kp", "b", "(B)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("kr", "a", "(B)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("l", "a", "(B)V", "clearStatics", "Assigns null to 4 static fields of the class.");
method("la", "a", "(B)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("lb", "a", "()V", "clearStatics", "Assigns null to 1 static field of the class.");
method("lc", "a", "(Z)V", "clearStatics", "Assigns null to 6 static fields of the class.");
method("ld", "a", "(I)V", "clearStatics", "Assigns null to 14 static fields of the class.");
method("lg", "b", "(I)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("lh", "f", "(I)V", "clearStatics", "Assigns null to 8 static fields of the class.");
method("lk", "h", "(I)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("lm", "a", "(Z)V", "clearStatics", "Assigns null to 4 static fields of the class.");
method("lo", "l", "(I)V", "clearStatics", "Assigns null to 1 static field of the class.");
method("lp", "f", "(I)V", "clearStatics", "Assigns null to 6 static fields of the class.");
method("lr", "b", "(I)V", "clearStatics", "Assigns null to 7 static fields of the class.");
method("ls", "a", "(I)V", "clearStatics", "Assigns null to 9 static fields of the class.");
method("m", "e", "(I)V", "clearStatics", "Assigns null to 6 static fields of the class.");
method("ma", "i", "(I)V", "clearStatics", "Assigns null to 4 static fields of the class.");
method("mb", "d", "(I)V", "clearStatics", "Assigns null to 4 static fields of the class.");
method("mc", "d", "(Z)V", "clearStatics", "Assigns null to 6 static fields of the class.");
method("md", "j", "(I)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("mg", "g", "(B)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("mh", "a", "(I)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("mi", "a", "(B)V", "clearStatics", "Assigns null to 6 static fields of the class.");
method("mj", "g", "(I)V", "clearStatics", "Assigns null to 7 static fields of the class.");
method("ml", "d", "(B)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("mm", "e", "(I)V", "clearStatics", "Assigns null to 4 static fields of the class.");
method("mp", "a", "(I)V", "clearStatics", "Assigns null to 6 static fields of the class.");
method("mq", "b", "(B)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("mr", "a", "(Z)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("n", "a", "(I)V", "clearStatics", "Assigns null to 8 static fields of the class.");
method("na", "b", "(B)V", "clearStatics", "Assigns null to 4 static fields of the class.");
method("nd", "a", "(Z)V", "clearStatics", "Assigns null to 6 static fields of the class.");
method("nf", "b", "(B)V", "clearStatics", "Assigns null to 6 static fields of the class.");
method("ng", "a", "(I)V", "clearStatics", "Assigns null to 2 static fields of the class.");
method("nl", "a", "(I)V", "clearStatics", "Assigns null to 4 static fields of the class.");
method("nm", "a", "(B)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("nn", "a", "(B)V", "clearStatics", "Assigns null to 2 static fields of the class.");
method("no", "a", "(I)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("nq", "a", "()V", "clearStatics", "Assigns null to 2 static fields of the class.");
method("nr", "a", "(B)V", "clearStatics", "Assigns null to 9 static fields of the class.");
method("o", "a", "(B)V", "clearStatics", "Assigns null to 4 static fields of the class.");
method("oa", "b", "(I)V", "clearStatics", "Assigns null to 2 static fields of the class.");
method("oe", "a", "(I)V", "clearStatics", "Assigns null to 6 static fields of the class.");
method("og", "a", "(I)V", "clearStatics", "Assigns null to 4 static fields of the class.");
method("oi", "a", "(I)V", "clearStatics", "Assigns null to 6 static fields of the class.");
method("oj", "q", "(I)V", "clearStatics", "Assigns null to 7 static fields of the class.");
method("oo", "a", "(I)V", "clearStatics", "Assigns null to 6 static fields of the class.");
method("oq", "a", "(I)V", "clearStatics", "Assigns null to 4 static fields of the class.");
method("or", "b", "(I)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("os", "d", "(Z)V", "clearStatics", "Assigns null to 2 static fields of the class.");
method("p", "b", "(B)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("pc", "d", "(I)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("pd", "b", "(I)V", "clearStatics", "Assigns null to 6 static fields of the class.");
method("pg", "f", "(B)V", "clearStatics", "Assigns null to 4 static fields of the class.");
method("ph", "a", "(B)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("pi", "b", "()V", "clearStatics", "Assigns null to 1 static field of the class.");
method("pk", "a", "()V", "clearStatics", "Assigns null to 8 static fields of the class.");
method("pl", "a", "(I)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("po", "a", "(B)V", "clearStatics", "Assigns null to 6 static fields of the class.");
method("q", "f", "(B)V", "clearStatics", "Assigns null to 2 static fields of the class.");
method("qa", "e", "(I)V", "clearStatics", "Assigns null to 12 static fields of the class.");
method("qc", "f", "(I)V", "clearStatics", "Assigns null to 4 static fields of the class.");
method("qe", "a", "(B)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("qf", "a", "(I)V", "clearStatics", "Assigns null to 4 static fields of the class.");
method("qg", "c", "(I)V", "clearStatics", "Assigns null to 7 static fields of the class.");
method("qh", "d", "(B)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("qj", "a", "(B)V", "clearStatics", "Assigns null to 4 static fields of the class.");
method("qk", "f", "(I)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("ql", "a", "(B)V", "clearStatics", "Assigns null to 4 static fields of the class.");
method("qn", "a", "(I)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("qo", "a", "(I)V", "clearStatics", "Assigns null to 2 static fields of the class.");
method("qp", "b", "(B)V", "clearStatics", "Assigns null to 2 static fields of the class.");
method("qq", "a", "(I)V", "clearStatics", "Assigns null to 11 static fields of the class.");
method("qr", "e", "(I)V", "clearStatics", "Assigns null to 2 static fields of the class.");
method("qs", "a", "(B)V", "clearStatics", "Assigns null to 2 static fields of the class.");
method("r", "a", "(I)V", "clearStatics", "Assigns null to 2 static fields of the class.");
method("ra", "a", "(Z)V", "clearStatics", "Assigns null to 6 static fields of the class.");
method("rd", "a", "(I)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("re", "a", "(B)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("rf", "c", "(Z)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("ri", "a", "(B)V", "clearStatics", "Assigns null to 4 static fields of the class.");
method("rj", "i", "(I)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("rk", "a", "(I)V", "clearStatics", "Assigns null to 10 static fields of the class.");
method("rl", "a", "(I)V", "clearStatics", "Assigns null to 9 static fields of the class.");
method("rn", "a", "(Z)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("ro", "a", "(B)V", "clearStatics", "Assigns null to 8 static fields of the class.");
method("rp", "a", "(I)V", "clearStatics", "Assigns null to 4 static fields of the class.");
method("rs", "h", "(I)V", "clearStatics", "Assigns null to 10 static fields of the class.");
method("sa", "b", "(I)V", "clearStatics", "Assigns null to 6 static fields of the class.");
method("sc", "f", "(B)V", "clearStatics", "Assigns null to 1 static field of the class.");
method("se", "a", "(B)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("sg", "f", "(B)V", "clearStatics", "Assigns null to 4 static fields of the class.");
method("sh", "b", "(B)V", "clearStatics", "Assigns null to 1 static field of the class.");
method("si", "e", "(B)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("sj", "a", "(B)V", "clearStatics", "Assigns null to 4 static fields of the class.");
method("sk", "a", "(I)V", "clearStatics", "Assigns null to 2 static fields of the class.");
method("sl", "l", "(I)V", "clearStatics", "Assigns null to 6 static fields of the class.");
method("sm", "f", "(I)V", "clearStatics", "Assigns null to 1 static field of the class.");
method("sn", "a", "(I)V", "clearStatics", "Assigns null to 2 static fields of the class.");
method("sp", "a", "(I)V", "clearStatics", "Assigns null to 2 static fields of the class.");
method("sq", "a", "(B)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("sr", "a", "(B)V", "clearStatics", "Assigns null to 2 static fields of the class.");
method("ss", "a", "(I)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("t", "a", "(B)V", "clearStatics", "Assigns null to 4 static fields of the class.");
method("ta", "a", "(B)V", "clearStatics", "Assigns null to 6 static fields of the class.");
method("tb", "a", "(I)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("tc", "e", "(Z)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("td", "a", "(I)V", "clearStatics", "Assigns null to 4 static fields of the class.");
method("te", "a", "(I)V", "clearStatics", "Assigns null to 2 static fields of the class.");
method("tg", "a", "(I)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("ti", "b", "(I)V", "clearStatics", "Assigns null to 7 static fields of the class.");
method("tj", "a", "(B)V", "clearStatics", "Assigns null to 2 static fields of the class.");
method("tl", "k", "(I)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("tq", "b", "(I)V", "clearStatics", "Assigns null to 7 static fields of the class.");
method("tr", "g", "(I)V", "clearStatics", "Assigns null to 7 static fields of the class.");
method("ts", "a", "(B)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("u", "b", "(I)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("ua", "a", "(I)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("ub", "g", "(I)V", "clearStatics", "Assigns null to 6 static fields of the class.");
method("ud", "a", "(I)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("uf", "a", "(B)V", "clearStatics", "Assigns null to 1 static field of the class.");
method("uh", "a", "(I)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("ui", "c", "(I)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("uk", "a", "(B)V", "clearStatics", "Assigns null to 1 static field of the class.");
method("um", "a", "(B)V", "clearStatics", "Assigns null to 4 static fields of the class.");
method("un", "a", "(I)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("uo", "a", "(Z)V", "clearStatics", "Assigns null to 6 static fields of the class.");
method("ur", "f", "(B)V", "clearStatics", "Assigns null to 4 static fields of the class.");
method("us", "a", "(I)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("v", "a", "(I)V", "clearStatics", "Assigns null to 1 static field of the class.");
method("va", "a", "(I)V", "clearStatics", "Assigns null to 4 static fields of the class.");
method("vc", "a", "(I)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("ve", "g", "(I)V", "clearStatics", "Assigns null to 2 static fields of the class.");
method("vf", "a", "(I)V", "clearStatics", "Assigns null to 1 static field of the class.");
method("vh", "a", "(B)V", "clearStatics", "Assigns null to 2 static fields of the class.");
method("vl", "b", "(B)V", "clearStatics", "Assigns null to 6 static fields of the class.");
method("vm", "g", "(I)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("vn", "a", "(B)V", "clearStatics", "Assigns null to 8 static fields of the class.");
method("vo", "a", "(I)V", "clearStatics", "Assigns null to 2 static fields of the class.");
method("vp", "e", "(B)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("vr", "a", "(Z)V", "clearStatics", "Assigns null to 2 static fields of the class.");
method("vs", "a", "(I)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("w", "m", "(I)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("wa", "a", "(I)V", "clearStatics", "Assigns null to 7 static fields of the class.");
method("wb", "a", "(I)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("wc", "a", "(I)V", "clearStatics", "Assigns null to 2 static fields of the class.");
method("wd", "e", "(Z)V", "clearStatics", "Assigns null to 8 static fields of the class.");
method("we", "a", "(I)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("wf", "a", "(B)V", "clearStatics", "Assigns null to 4 static fields of the class.");
method("wg", "a", "(B)V", "clearStatics", "Assigns null to 6 static fields of the class.");
method("wh", "b", "(Z)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("wi", "a", "(B)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("wj", "a", "(B)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("wk", "a", "(B)V", "clearStatics", "Assigns null to 2 static fields of the class.");
method("wm", "a", "(Z)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("wn", "b", "()V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("wo", "a", "(B)V", "clearStatics", "Assigns null to 1 static field of the class.");
method("wp", "a", "(B)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("wq", "a", "(B)V", "clearStatics", "Assigns null to 1 static field of the class.");
method("bs", "a", "(I[BBI)I", "crc32", "Updates a CRC-32 register with the table over a byte range and returns the complemented result.");
method("ps", "a", "([II[III)V", "copyInts", "Copies a range of ints in blocks of eight when the arrays differ.");
method("ps", "a", "([Ljava/lang/Object;I[Ljava/lang/Object;II)V", "copyObjects", "Copies a range of objects in blocks of eight when the arrays differ.");
method("ps", "a", "([BI[BII)V", "copyBytes", "Copies a range of bytes in blocks of eight when the arrays differ.");
method("ps", "a", "([III)V", "zeroFill", "Sets a range of ints to zero in blocks of eight.");
method("lb", "a", "([BI[BII)I", "decompress", "Stores the buffers in the shared state and runs the block decoder until the input ends.");
method("lb", "a", "(ILna;)I", "readBits", "Refills the 32-bit buffer from the input and returns the requested number of bits.");
method("lb", "d", "(Lna;)B", "readByte", "Reads eight bits.");
method("lb", "c", "(Lna;)B", "readBit", "Reads one bit.");
method("lb", "e", "(Lna;)V", "collectUsedSymbols", "Stores the symbols marked as used in order.");
method("lr", "a", "(II[IB[Ljava/lang/Object;)V", "quickSort", "Sorts the int keys between two indices and moves the object values along.");
method("lr", "a", "(II)[B", "allocateByteArray", "Returns a pooled byte array of one of the common sizes or allocates a new one.");
method("je", "a", "(IB)I", "sine", "Looks up a sine value for a 13-bit angle in the quarter table with sign by quadrant.");
method("oh", "b", "(II)I", "cosine", "Looks up a cosine value for a 13-bit angle in the quarter table with sign by quadrant.");
method("ho", "a", "(IILjava/lang/String;)Lli;", "createSocketConnector", "Creates a ProxySocketConnector and stores the port and host.");
method("ng", "a", "(Lsl;B)Z", "readBoolean", "Reads one bit from the packet bit reader and returns whether it is 1.");
method("oa", "a", "(IB)C", "cp1252ToChar", "Maps a byte to a char, using the Windows-1252 table for 128 to 159 and throwing for zero.");
method("uq", "a", "(III[Ljava/lang/String;Lvr;)Ldc;", "createGameState", "Constructs a GameState from the arguments.");
method("qj", "a", "(BLdc;Lob;)Lqa;", "readPlacementOrder", "Reads a star index and a count from the packet into a PlacementOrder.");
method("hm", "a", "(Lqa;Lob;Z)V", "writePlacementOrder", "Writes the star index and the count of a PlacementOrder to the packet.");
method("lp", "a", "(Lmg;BLob;)V", "writeFleetMove", "Writes the origin, destination and ship count of a FleetMove to the packet.");
method("qq", "a", "(Ldc;ILob;)Lmg;", "readFleetMove", "Reads the origin, destination and ship count of a FleetMove from the packet.");
method("mg", "a", "(Ldc;Lob;I)Lln;", "readStar", "Reads a star index from the packet and returns the star of the map.");
method("us", "a", "(Lob;[Lfs;I)Lfs;", "readPlayer", "Reads a player index from the packet and returns the player or null.");
method("ur", "a", "(Ldc;ILob;)Lfs;", "readGamePlayer", "Reads a player of the game's player array from the packet.");
method("im", "a", "(Lfs;Lob;I)V", "writePlayer", "Writes the player index, or -1, to the packet.");
method("di", "a", "(Lln;ZLob;)V", "writeStar", "Writes the star index, or -1, to the packet.");
method("km", "j", "(I)V", "handleCameraInput", "Scrolls and zooms the map camera from the arrow keys, plus and minus keys, mouse drag and wheel.");
method("km", "a", "(III)V", "handleMapPointer", "Tracks a press and drag on the map and, on release without a drag, selects or cancels stars and project targets.");
method("km", "a", "(ILln;Lln;I)V", "queueProjectUse", "Reuses or creates the local player's ProjectUse of a kind and stores its target stars.");
method("km", "b", "(II)V", "runTurnAndPrepareReplay", "Processes the turn with a new TurnEventLog and builds the fleet, battle and snapshot lists for the replay.");
method("km", "a", "(ZILln;Lln;)V", "queueFleetMove", "Reuses or creates the local player's FleetMove between two stars and moves ships out of the origin.");
method("km", "a", "(BLmg;)Z", "handleFleetClick", "Changes the size of a clicked FleetMove by one or by modifier-key amounts.");
method("kq", "a", "(I[Lfs;[I[I[Lfs;[Lqk;BI)V", "showResultsDialog", "Fills the results window with a title, one row per player and the projected winners.");
method("kq", "a", "(IIII)V", "drawResourceHelp", "Draws the help page with the resource conversion rows and their fleet counts.");
method("kq", "a", "([Lfs;I)V", "updatePlayerList", "Grows the per-player arrays when players are added and rebuilds the player panels.");
method("tc", "k", "(I)V", "deactivateAll", "Clears the active flag of every dialog and the focused widget.");
method("tc", "i", "(I)V", "updateDialogs", "Animates each dialog, unlinks the ones that report closed and refreshes the focused widget.");
method("tc", "h", "(B)V", "removeClosedDialogs", "Unlinks each dialog whose closed test is true.");
method("tc", "g", "(B)Lw;", "getActiveDialog", "Returns the first dialog whose active flag is set.");
method("tc", "a", "(I)Lvg;", "findFocusedWidget", "Returns the focused widget of the active dialog.");
method("tc", "a", "(ZLvg;)V", "addDialog", "Adds a Dialog to the deque, stores its active flag and attaches it to this root.");
method("w", "k", "(I)Z", "isClosed", "Recomputes the slide target and returns true when the animation counter is zero and the dialog is not active.");
method("w", "a", "(B)Z", "animate", "Moves the slide counter toward its target and returns true when the dialog is closed.");
method("w", "b", "(IIB)V", "centre", "Sets the bounds so that a dialog of the given width and height is centred on the screen.");
method("f", "i", "(I)Lvg;", "findFocusedChild", "Returns the first child that has focus.");
method("f", "a", "(Lvg;Z)Z", "isBeforeFocusedChild", "Walks the siblings before the focused child and tests whether the argument is among them.");
method("f", "a", "(Lvg;I)Z", "isAfterFocusedChild", "Walks the siblings after the focused child and tests whether the argument is among them.");
method("tr", "c", "(Lln;I)V", "drawStarLayers", "Draws the star's glow, project icons and, when zoomed in, its labels.");
method("tr", "a", "(Lln;III)Lmg;", "findFleetNear", "Returns an incoming FleetMove of the viewer whose midpoint lies within nine pixels of the point.");
method("tr", "a", "(Lln;B)V", "drawStarSprite", "Selects an animation frame from the tick count and star kind and draws the star sprite.");
method("tr", "a", "(Lpf;ZZZ)V", "drawFleetVisuals", "Draws each FleetVisual along its path between projected star positions.");
method("tr", "a", "(BII)V", "drawBattleSummaries", "Draws the owner colours and ship counts of each BattleSnapshot next to its star.");
method("ms", "a", "(Lob;B)V", "write", "Abstract: writes the message fields to the packet.");
method("ms", "a", "(B)Lds;", "getKind", "Abstract: returns the MessageKind of the message.");
method("gk", "a", "(B)Ljava/lang/String;", "getMessage", "Returns the diagnostic text for the current input, or null while the input is empty or still changing.");
method("gk", "a", "(I)Z", "isEmpty", "Returns whether the bound field text is null or empty.");
method("gk", "c", "(I)Lu;", "getState", "Returns the ValidationState for the current input, using the waiting and empty tokens while it is changing.");
method("gk", "b", "(I)V", "notifyChanged", "Records the time of the last text change.");
method("ki", "a", "(B)Lgk;", "getValidationSource", "Returns the ValidationSource attached to the widget.");
method("da", "a", "(Z)Lu;", "computeState", "Abstract: evaluates the ValidationState once the debounce time has passed.");
method("da", "c", "(B)Ljava/lang/String;", "computeMessage", "Abstract: evaluates the diagnostic message once the debounce time has passed.");
method("ml", "b", "(ILjava/lang/String;)Lu;", "computeStateFor", "Abstract: evaluates the ValidationState of a given text.");
method("ml", "a", "(ZLjava/lang/String;)Ljava/lang/String;", "computeMessageFor", "Abstract: evaluates the diagnostic message of a given text.");
method("aj", "a", "(Ljava/lang/StringBuilder;IIC)Ljava/lang/StringBuilder;", "padWithChar", "Sets the builder length and fills the new characters with the given char.");
method("ak", "a", "(ILjava/lang/CharSequence;C)I", "countChar", "Counts how often a character occurs in the sequence.");
method("hb", "a", "(B)Loh;", "first", "Abstract: returns the first node of the wrapped container and starts a traversal.");
method("hb", "a", "(Z)Loh;", "next", "Abstract: returns the next node of the traversal.");
method("hb", "b", "(B)I", "size", "Abstract: returns the number of nodes in the wrapped container.");
method("el", "a", "(BLvp;)V", "addLast", "Unlinks the node from its third links and splices it before the sentinel.");
method("el", "a", "(Z)Lvp;", "startForward", "Returns the first node and stores the following one as the cursor.");
method("el", "b", "(I)I", "size", "Counts nodes from the sentinel along the third links.");
method("wb", "a", "(BLcn;)V", "addLast", "Unlinks the node from its fourth links and splices it before the sentinel.");
method("wb", "e", "(I)Lcn;", "startForward", "Returns the first node and stores the following one as the cursor.");
method("wb", "d", "(I)Lcn;", "nextForward", "Returns the cursor node and advances it.");
method("wb", "a", "(B)V", "clear", "Unlinks every node from the fourth links.");
method("wb", "c", "(I)I", "size", "Counts nodes from the sentinel along the fourth links.");
method("wb", "a", "([Lln;I)[[I", "computeShortestHops", "Runs Floyd-Warshall over links between stars of the same territory and returns the hop matrix.");
method("vp", "d", "(Z)V", "unlinkTertiary", "Joins the third-link neighbours and clears both third links.");
method("cn", "f", "(B)V", "unlinkQuaternary", "Joins the fourth-link neighbours and clears both fourth links.");
method("gm", "a", "(BI)V", "setVolume", "Stores the volume and applies a scaled value to the PcmSampleStream.");
method("fa", "a", "(Lgk;I)V", "setValidationSource", "Stores the ValidationSource of the text field.");
method("ga", "a", "(III)V", "setFineTuning", "Stores the data-entry value of a channel and the frequency ratio 2 to the power of its scaled value.");
method("od", "a", "(ILgo;)V", "onEnter", "Called when the Enter key is pressed in the text field.");
method("od", "a", "(Lgo;I)V", "onTextChanged", "Called when the text of the field changes.");
method("go", "i", "(B)V", "fireEnter", "Calls the TextFieldListener onEnter callback for the Enter key.");
method("ka", "c", "(B)Z", "isChatEnabled", "Returns the chat flag that setChatEnabled stores.");
method("mh", "d", "(I)I", "nextInt", "Refills the 256-entry result array when empty and returns the next value.");
method("mh", "c", "(I)V", "refill", "Runs the ISAAC generation pass that fills the result array from the state array.");
method("mh", "a", "(B)V", "seed", "Mixes the seed words with the golden-ratio constant into the state array.");
method("kq", "a", "(Ljava/lang/String;ZI)V", "setPanelVisible", "Sets the visible flag of the production, projects, fleets, diplomacy, victory or turn panel named by the prefix.");
method("kq", "a", "(Ljava/lang/String;ZB)V", "setPanelVisible", "Sets the visible flag of the production, projects, fleets, diplomacy or victory panel named by the prefix.");
method("kq", "a", "(IIBI)V", "drawConquestObjectiveHelp", "Draws the objective heading followed by the Conquest description text.");
method("kq", "c", "(IIII)V", "drawSolObjectiveHelp", "Draws the objective heading followed by the Sol description and its icon row.");
method("kq", "b", "(IIII)V", "drawPointsObjectiveHelp", "Draws the objective heading followed by the Points description and its icon rows.");
method("kq", "e", "(B)V", "refreshTerritoryRows", "Writes each production row's territory number and a text label from the territory's count.");
method("kq", "a", "(BLkm;)V", "setSession", "Stores the game session and rebuilds the panel layout.");
method("kq", "a", "(ZLjava/lang/String;)V", "drawTooltip", "Draws a text box near the mouse position, clamped to the screen.");
method("kq", "e", "(I)V", "refreshFleetsPanel", "Totals the stars' ship counts per owner and fills the fleets panel.");
method("kq", "f", "(I)V", "refreshProductionPanel", "Rebuilds the production panel rows for the local player's territories.");
method("km", "a", "(B)I", "getPressedCommandKey", "Returns the single pressed key among Q, V and R, or 0 when none or several are down.");
method("km", "a", "(Ll;I)V", "setGalaxyMap", "Gives the map to the game state and map view and allocates the per-star arrays.");
method("km", "i", "(I)V", "writeOrdersPacket", "Writes packet 60 with the turn number, project uses and fleet moves.");
method("km", "h", "(I)V", "clearStatics", "Assigns null to five static fields of the class.");
method("ga", "a", "(BIII)V", "noteOff", "Detaches the voice playing a note on a channel and releases it unless sustain holds it.");
method("ga", "a", "(IIIB)V", "noteOn", "Releases any matching note, then starts a voice for the note and velocity on the channel.");
method("ga", "a", "(II)V", "allNotesOff", "Releases every held voice of a channel, or of all channels when negative.");
method("ga", "a", "(IIB)V", "setProgram", "Stores the program of a channel and clears its cached per-note patches.");
method("ga", "b", "(Lqq;B)I", "computePitch", "Combines a voice's key, vibrato and the channel pitch wheel into one pitch value.");
method("ga", "a", "(Lqq;B)I", "computePan", "Derives the voice's pan gain from its pan setting and the channel pan controller.");
method("ga", "a", "(Lqq;I)I", "computeVolume", "Combines channel volume, expression, velocity and envelope into the voice's output volume.");
method("ga", "a", "(B)V", "tickSequencer", "Steps the track events up to the next scheduled tick, wrapping loops.");
method("tr", "c", "(III)V", "updateHoverFade", "Counts the hover fade timer up while the hovered star is unchanged and down otherwise.");
method("hs", "a", "(Ljava/awt/Canvas;B)V", "detachInputListeners", "Remove original keyboard/focus,mouse/motion/focus and optional wheel listeners from supplied canvas. Complete concrete remove*Listener helpers and four incoming contexts read.Correct builder-owned attachInputListeners alias/evidence;preserve callback types,nullable wheel gate,byte-derived remainder after removals and exception order. Identifier-only: preserve descriptors/modifiers and override closure, full primitive domains and int companions, all guards/recursion, literals, aliases, allocations, RNG/clock/locks, raster state, integer overflow/casts/FP, partial mutations and call/exception order.");
method("hs", "a", "(IIIII)Lln;", "createHexStar", "Creates a star at the hex grid cell of the given index, offsetting every second row.");
method("hs", "b", "(Ll;I)V", "fillMissingResources", "Gives random resource values to every star whose four resource values are all zero.");
method("al", "c", "(II[B[IIIIIIIILal;II)I", "mixStereoInterpolatedBackward", "Linearly interpolates samples into the stereo output at a fractional backward step.");
method("al", "b", "(I[B[IIIIIIIILal;)I", "mixStereoForward", "Mixes 8-bit samples into the stereo output, stepping forward at one sample per frame.");
method("al", "b", "(I[B[IIIIIIIIIILal;)I", "mixStereoRampBackward", "Mixes backward into the stereo output while both channel gains ramp.");
method("al", "a", "(I[B[IIIIIIIIIILal;)I", "mixStereoRampForward", "Mixes forward into the stereo output while both channel gains ramp.");
method("al", "d", "(II[B[IIIIIIIILal;II)I", "mixStereoInterpolatedForward", "Linearly interpolates samples into the stereo output at a fractional forward step.");
method("al", "b", "(II[B[IIIIIIILal;II)I", "mixMonoInterpolatedBackward", "Linearly interpolates samples into the output with one gain, stepping backward.");
method("al", "a", "(II[B[IIIIIIIILal;II)I", "mixMonoInterpolatedRampBackward", "Interpolated backward mix whose single gain ramps.");
method("al", "b", "(II[B[IIIIIIIILal;II)I", "mixMonoInterpolatedRampForward", "Interpolated forward mix whose single gain ramps.");
method("al", "a", "([B[IIIIIIILal;)I", "mixMonoForward", "Mixes 8-bit samples into the output with one gain, stepping forward.");
method("al", "a", "(II[B[IIIIIIIIIILal;II)I", "mixStereoInterpolatedRampForward", "Interpolated forward stereo mix whose channel gains ramp.");
method("al", "b", "([B[IIIIIIILal;)I", "mixMonoBackward", "Mixes 8-bit samples into the output with one gain while stepping backward.");
method("al", "a", "(I[B[IIIIIIIILal;)I", "mixStereoBackward", "Mixes 8-bit samples into the stereo output while stepping backward.");
method("al", "a", "([B[IIIIIIIILal;)I", "mixMonoRampBackward", "Mixes backward with a single gain that ramps each sample.");
method("al", "a", "(II[B[IIIIIIILal;II)I", "mixMonoInterpolatedForward", "Linearly interpolates samples into the output with one gain, stepping forward.");
method("al", "b", "(II[B[IIIIIIIIIILal;II)I", "mixStereoInterpolatedRampBackward", "Interpolated backward stereo mix whose channel gains ramp.");
method("al", "b", "([B[IIIIIIIILal;)I", "mixMonoRampForward", "Mixes forward with a single gain that ramps each sample.");
method("al", "b", "([IIIII)I", "mixForwardSegment", "Picks the forward mix kernel for the speed, channel layout and gain ramp and mixes into the buffer.");
method("al", "a", "([IIIII)I", "mixBackwardSegment", "Picks the backward mix kernel for the speed, channel layout and gain ramp and mixes into the buffer.");
method("al", "c", "(II)V", "setVolumeNow", "Sets the target volume and pan and applies them with no ramp.");
method("al", "a", "(III)V", "rampVolume", "Ramps the left and right gains to the new volume and pan over the given number of frames.");
method("al", "a", "(II)V", "rampVolumeKeepPan", "Ramps to the new volume over the given frames while keeping the current pan.");
method("al", "k", "()V", "applyTargetVolume", "Copies the target volume into the current gains for both channels.");
method("al", "j", "()V", "finishRamp", "Ends any gain ramp and jumps to the target volume.");
method("dc", "b", "(II)[[Z", "decodeAllianceMatrix", "Reads one alliance bit per player pair from the integer into the players' alliance arrays.");
method("rg", "b", "(I)V", "clearStatics", "Assigns null to 6 static fields of the class.");
method("ge", "a", "(I)V", "clearStatics", "Assigns null to 4 static fields of the class.");
method("f", "j", "(I)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("ae", "b", "(I)V", "clearStatics", "Assigns null to 6 static fields of the class.");
method("aj", "a", "(I)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("co", "d", "(B)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("de", "a", "(B)V", "clearStatics", "Assigns null to 2 static fields of the class.");
method("e", "b", "(I)V", "clearStatics", "Assigns null to 2 static fields of the class.");
method("ee", "a", "(Z)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("ei", "a", "(B)V", "clearStatics", "Assigns null to 6 static fields of the class.");
method("ej", "a", "(Z)V", "clearStatics", "Assigns null to 2 static fields of the class.");
method("en", "a", "(I)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("ep", "b", "(I)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("ig", "a", "(B)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("jg", "b", "(I)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("jh", "d", "(B)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("kc", "a", "(Z)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("le", "a", "(I)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("lq", "a", "(B)V", "clearStatics", "Assigns null to 4 static fields of the class.");
method("mf", "f", "(I)V", "clearStatics", "Assigns null to 6 static fields of the class.");
method("nc", "d", "(I)V", "clearStatics", "Assigns null to 4 static fields of the class.");
method("ne", "c", "(Z)V", "clearStatics", "Assigns null to 4 static fields of the class.");
method("np", "b", "(Z)V", "clearStatics", "Assigns null to 4 static fields of the class.");
method("ns", "j", "(B)V", "clearStatics", "Assigns null to 4 static fields of the class.");
method("pl", "a", "(ZB)V", "pollQuickChatHelpPanel", "Poll the retained QuickChatHelpPanel by forwarding the boolean to updateAndCheckDismissed with -1; clear the retained panel only when dismissed. Byte other than -26 additionally nulls the caption before the panel lookup. Full owner, both incoming caller bodies and complete dismissal helper read. Preserve both byte branches, boolean forwarding, repeated shared-field reads, aliases, partial mutations, guards, descriptors/modifiers and call/exception order. Identifier-only correction of the former clearStatics alias; the separate int cleanup overload remains unchanged.");
method("qi", "a", "(I)V", "clearStatics", "Assigns null to 2 static fields of the class.");
method("r", "a", "(BZ)V", "clearStatics", "Assigns null to 2 static fields of the class.");
method("rh", "a", "(I)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("rq", "b", "(I)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("s", "a", "(B)V", "clearStatics", "Assigns null to 4 static fields of the class.");
method("so", "d", "(I)V", "clearStatics", "Assigns null to 5 static fields of the class.");
method("tm", "d", "(I)V", "clearStatics", "Assigns null to 7 static fields of the class.");
method("tp", "a", "(B)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("uc", "e", "(B)V", "clearStatics", "Assigns null to 3 static fields of the class.");
method("hn", "a", "(III)V", "set", "Stores a value at an index, growing the array and the highest used index as needed.");
method("hn", "b", "(BI)V", "grow", "Replaces the backing array with a larger copy.");
method("hn", "b", "(II)I", "nextCapacity", "Computes the grown capacity for the backing array.");
method("hn", "a", "(IZ)V", "removeAt", "Removes the element at an index and shifts the later elements down.");
method("hn", "a", "(BI)I", "get", "Returns the element at an index or throws when it is past the highest used index.");
method("hn", "a", "(B)I", "size", "Returns the highest used index plus one.");
method("hn", "a", "(II)V", "add", "Appends a value after the highest used index.");
method("cb", "a", "([BB)V", "setBytes", "Copies the bytes into a newly allocated direct buffer.");
method("cb", "a", "(Z)[B", "toByteArray", "Reads the whole direct buffer back into a byte array.");
method("bi", "c", "(III)V", "drawAdditive", "Adds the non-zero pixels to the target with saturation, scaled by an intensity out of 256.");
method("bi", "a", "(III[I[IIIIIIIII)V", "blitAdditiveRows", "Row kernel that adds each non-zero pixel to the target with per-channel saturation.");
method("bi", "a", "(III[I[IIIIIIIIII)V", "blitAdditiveIntensityRows", "Row kernel that scales each non-zero pixel by an intensity and adds it to the target with saturation.");
method("bi", "b", "(III)V", "drawColourised", "Copies the pixels, multiplying grey ones by a colour and leaving coloured ones unchanged.");
method("bi", "a", "([I[IIIIIIIIIII)V", "blitColouriseRows", "Row kernel that multiplies grey pixels by a colour and copies other non-zero pixels.");
method("bi", "c", "(IIIII)V", "drawScaledAdditive", "Draws the sprite stretched to a size and adds it to the target with an intensity.");
method("bi", "a", "(IIII[I[IIIIIIIIIII)V", "blitScaledAdditiveRows", "Row kernel that steps through the source in 16-bit fixed point and adds non-zero pixels with saturation.");
method("bi", "a", "(IIII[I[IIIIIIIIIIII)V", "blitScaledAdditiveIntensityRows", "Scaled row kernel that scales each non-zero pixel by an intensity before adding it.");
method("bi", "b", "([I[IIIIIIIIIII)V", "blitScaledRows", "Row kernel that steps through the source in 16-bit fixed point and copies non-zero pixels.");
method("bi", "a", "([I[IIIIIIIIIIII)V", "blitScaledAlphaRows", "Scaled row kernel that blends non-zero pixels over the target with an alpha.");
method("nq", "a", "(Ljava/lang/String;)Ljava/lang/String;", "escapeMarkup", "Replaces each less-than and greater-than character with its lt or gt tag.");
method("nq", "a", "(Lnq;Ljava/lang/String;I)Ljava/lang/String;", "truncateWithEllipsis", "Shortens the string with three dots when it is wider than the given width.");
method("nq", "b", "(Ljava/lang/String;IIIII)V", "drawJustified", "Sets the colours, computes the space padding for a target width and draws the string.");
method("nq", "b", "(Ljava/lang/String;I)V", "computeJustifySpacing", "Counts the spaces outside tags and divides the missing width among them.");
method("nq", "b", "(Ljava/lang/String;)V", "applyTag", "Handles one markup tag such as a colour or transparency change.");
method("kq", "b", "(Ljava/lang/String;I)V", "runConsoleCommand", "Handles typed debug commands such as stage numbers and zoomtohome.");
method("kq", "a", "(IIIIBI)V", "drawPlayerRow", "Draws a player row with a value, a rank label and the name in the player colour, with a given alpha.");
method("kq", "a", "(IIIII)V", "drawPlayerRow", "Draws a player row with a value, a rank label and the name in the player colour.");
method("kq", "a", "(BZ)V", "drawOverlays", "Draws the pending overlay windows when their counters are positive.");
method("kq", "i", "(I)V", "buildDiplomacyPanel", "Creates one diplomacy row per player and adds them to the diplomacy panel.");
method("kq", "a", "(BLfs;)V", "refreshDiplomacyRow", "Updates one player's diplomacy row for the local player's alliance state.");
method("kq", "n", "(I)V", "refreshAllPanels", "Refreshes the fleets and production panels and every player's diplomacy row.");
method("tr", "a", "(BLpf;)V", "updateFleetTrailPoints", "Update each fleet visual twenty-slot trail ring with one or two interpolated samples per replay tick, using original elevated trajectory, and emit FleetTrailPoint at retained marker time. Complete58line body and all3replay tick callers read. Clarifies prior drawFleetTrails alias:actual raster drawing remains in replay-effects method. Preserve speed-dependent sample loop, marker test against unchanged replay timer, allocations, byte early return and queue insertion order. Identifier-only: preserve descriptors/modifiers, full primitive domains, guards/recursion, literals, array/queue aliases, allocations, RNG/clock/locks, clipping/raster state, signed overflow/casts, FP operation order/NaNs, partial writes and call/exception order.");
method("tr", "b", "(IIB)V", "drawAnnotations", "Draws each star annotation that is within its 150-tick display window.");
method("tr", "a", "(IIII)V", "updateHoverTarget", "Finds the fleet or star under the pointer and stores it as the hover target.");
method("tr", "a", "(Lpf;Lpf;ZIZLel;)V", "drawMap", "Draws the whole star map, its overlays and fleets for the current tick.");
method("ka", "a", "(Lln;B)I", "starWeight", "Weights a star by its ships, doubled with five added when flagged, plus its neighbour count.");
method("cj", "a", "(Lln;B)I", "starWeight", "Weights a star by its ships, doubled with five added when flagged, plus its neighbour count.");
method("ka", "d", "(Lln;I)I", "starPriority", "Returns the star's weight with a minimum of one.");
method("cj", "d", "(Lln;I)I", "starPriority", "Returns the ship count plus neighbour count with a minimum of one.");
method("ka", "g", "(I)V", "chooseTargetPlayer", "Scores every player against the stars this AI could win and remembers the last player with a negative score.");
method("cj", "g", "(I)V", "chooseTargetPlayer", "Picks the player this AI should attack from the players that are neither allies nor eliminated.");
method("ka", "a", "(IILfs;)I", "scorePlayer", "Rates one player as a target from alliance state and the stars it owns.");
method("uj", "a", "(Lfs;I)V", "sendTurnChat", "Picks a chat phrase from the player's score and alliance state and sends it through the host.");
method("uj", "a", "(Lfs;B)V", "sendWarningChat", "Picks a warning phrase for a player with a negative score and sends it through the host.");
method("hi", "a", "(ILjava/util/Random;I)I", "randomBelow", "Returns a random integer from zero up to but excluding the bound.");
method("rg", "a", "(IIB)I", "randomInRange", "Returns a random integer between the two bounds inclusive.");
method("ga", "a", "(IB)V", "handleMessage", "Decodes a packed MIDI short message and dispatches note, pressure, controller, program and pitch wheel events.");
method("ga", "a", "(IIZI)V", "onPolyPressure", "Receives a polyphonic key pressure event and ignores it.");
method("ga", "a", "(IBI)V", "onChannelPressure", "Receives a channel pressure event and ignores it.");
method("ga", "b", "(IBI)V", "setPitchWheel", "Stores the pitch wheel value of a channel.");
method("ga", "c", "(II)V", "setMasterVolume", "Stores the master volume that scales every voice.");
method("ga", "e", "(I)V", "stop", "Stops the current track and releases its voices.");
method("om", "b", "(III[I[IIIIIIIIII)V", "blitAdditiveIntensityRows", "Row kernel that scales each pixel by its alpha and an intensity and adds it to the target with saturation.");
method("om", "b", "([I[IIIIIIIIIIII)V", "blitScaledAlphaRows", "Scaled row kernel that blends pixels over the target using their alpha times a global alpha.");
method("om", "d", "([I[IIIIIIIII)V", "blitGlobalAlphaRows", "Row kernel that blends pixels over the target using their alpha times a global alpha.");
method("om", "d", "([I[IIIIIIIIIII)V", "blitColouriseRows", "Row kernel that multiplies grey pixels by a colour and blends with the pixel alpha.");
method("om", "c", "([I[IIIIIIII)V", "blitAlphaRows", "Row kernel that blends each pixel over the target with its own alpha.");
method("om", "d", "([I[IIIIIIII)V", "blitAlphaMirroredRows", "Row kernel that blends pixels over the target with their alpha while reading the source backward.");
method("om", "c", "([I[IIIIIIIIIII)V", "blitScaledRows", "Scaled row kernel that blends pixels over the target with their own alpha.");
method("om", "c", "([I[IIIIIIIII)V", "blitTintedRows", "Row kernel that tints the pixels with a colour and blends them with their alpha.");
method("om", "c", "(III)V", "drawAdditive", "Adds the sprite to the target with saturation, scaled by an intensity.");
method("om", "b", "(III)V", "drawColourised", "Draws the sprite with grey pixels multiplied by a colour.");
method("om", "b", "(IIII)V", "drawScaled", "Draws the sprite stretched to a width and height.");
method("om", "d", "(III)V", "drawTinted", "Draws the sprite tinted with a colour.");
method("om", "b", "(IIIII)V", "drawScaledAlpha", "Draws the stretched sprite with an extra alpha.");
method("om", "a", "(III)V", "drawAlpha", "Draws the sprite with its alpha multiplied by a global alpha.");
method("hh", "a", "([I[BIIIIIIIII)V", "blitGlyphTransposedAlphaRows", "Row kernel that blends a colour over the target wherever the transposed glyph mask is set.");
method("hh", "a", "([I[BIIIIIIII)V", "blitGlyphTransposedRows", "Row kernel that writes a colour wherever the transposed glyph mask is set.");
method("hh", "b", "([I[BIIIIIIII)V", "blitGlyphAlphaRows", "Row kernel that blends a colour over the target wherever the glyph mask is set.");
method("hh", "a", "([I[BIIIIIII)V", "blitGlyphRows", "Row kernel that writes a colour wherever the glyph mask is set, four pixels at a time.");
method("hh", "a", "([I[BIIIIIIIII[I[I)V", "blitGlyphClippedRows", "Row kernel that writes a colour for the glyph mask inside a per-row clip window.");
method("hh", "b", "(IIIIIIZ)V", "drawGlyph", "Clips and draws one glyph mask in a colour.");
method("hh", "b", "(IIIIIIIZ)V", "drawGlyphAlpha", "Clips and draws one glyph mask in a colour with an alpha.");
method("hh", "a", "(IIIIIIZ)V", "drawGlyphTransposed", "Clips and draws one glyph mask transposed in a colour.");
method("hh", "a", "(IIIIIIIZ)V", "drawGlyphTransposedAlpha", "Clips and draws one transposed glyph mask in a colour with an alpha.");
method("sm", "e", "(II)V", "drawItems", "Draws every menu item with its reveal animation and highlight.");
method("sm", "a", "(IZIZ)V", "drawItem", "Draws one menu item with its label or slider at the item position with an alpha.");
method("sm", "a", "(IIZ)V", "drawItem", "Draws one menu item with its label or slider at the item position.");
method("sm", "d", "(III)I", "findAchievementAt", "Return index0..24of achievement icon bounding box under supplied pointer coordinates, or-1. Full hit-test, achievement pointer caller and25icon renderer bodies read. Original layout is13icons then12in offset second row,32pixel hit bounds,42pixel spacing and sqrt(3)*21vertical offset. Preserve int<53drawItems callback before hit-testing, new int[4] allocation, saveClip then resetClip WITHOUT restore, all signed input/overflow/FPcasts, modifiers/descriptor, literals, aliases and call/exception order. Identifier-only clarification of prior findHexAt alias; no behavior changes.");
method("sm", "a", "(IZ)I", "itemWidth", "Returns the width of a menu item, a fixed width for sliders.");
method("sm", "b", "(IZ)I", "itemX", "Returns the horizontal position of a menu item.");
method("sm", "c", "(IZ)I", "itemY", "Returns the vertical position of a menu item.");
method("sm", "f", "(II)I", "rowHeight", "Returns the row height of the current menu screen.");
method("sm", "c", "(II)Ljava/lang/String;", "itemLabel", "Returns the label text for a menu item kind.");
method("aa", "k", "(I)Ljava/lang/String;", "linkEndTag", "Returns the markup that closes a coloured underlined link.");
method("aa", "l", "(I)Ljava/lang/String;", "linkStartTag", "Returns the markup that opens a coloured underlined link.");
method("aa", "a", "(ZLki;)Z", "validateField", "Checks one form field.");
method("aa", "d", "(Z)Z", "submitAccountCreation", "Validate every form field,optionally request suggestions,parse age with original NumberFormatException fallback-1,and begin account creation using retained inputs. Complete sole submit-button caller,validateAll and beginAccountCreation helpers read. Correct builder-owned validateAge alias and evidence;preserve guard bool,validation order,partial UI/request state and returned request-acceptance result. Identifier-only: preserve descriptors/modifiers and override closure, full primitive domains and int companions, all guards/recursion, literals, aliases, allocations, RNG/clock/locks, raster state, integer overflow/casts/FP, partial mutations and call/exception order.");
method("aa", "m", "(I)Z", "validateAll", "Validates every form field and reports whether all pass.");
method("wk", "a", "([Lbi;I)Lwk;", "setSprites", "Stores the sprite array of the style and returns the style.");
method("wk", "a", "(ILjava/lang/CharSequence;IZ)Z", "parseInt", "Parses a digit string in a radix from 2 to 36.");
method("wk", "a", "(Z)V", "reset", "Clears the sprites, text, flags and offsets of the style.");
method("wk", "a", "(BLwk;)V", "copyTo", "Copies every field of this style into another style.");
method("wk", "a", "(BLjava/awt/Component;)V", "attachMouseListeners", "Registers the mouse, motion and focus listeners on the component.");
method("bc", "a", "(Ljava/lang/String;B)I", "getGroupProgressByName", "Looks up a group by lower-cased name and returns its load progress.");
method("bc", "a", "(Ljava/lang/String;BLjava/lang/String;)Z", "isFileReadyByName", "Looks up a group and a file by lower-cased name and checks that the file is loaded.");
method("bc", "a", "(Ljava/lang/String;I)Z", "ensureGroupLoadedByName", "Looks up a group by lower-cased name and loads it.");
method("bc", "b", "(Ljava/lang/String;B)Z", "hasGroupByName", "Returns whether a group with the lower-cased name exists.");
method("bc", "a", "(BII)Z", "isFileReady", "Checks that a file of a group has been decoded or its group is loaded.");
method("bc", "a", "(ZI)[B", "getSingleFileBytes", "Returns the data of a group that holds exactly one file.");
method("bc", "b", "(II)Z", "ensureGroupLoaded", "Loads the group if it is not loaded and reports whether it is.");
method("th", "b", "(IIIIIIZ)V", "drawGlyph", "Clips and draws one anti-aliased glyph mask in a colour.");
method("th", "b", "(IIIIIIIZ)V", "drawGlyphAlpha", "Clips and draws one anti-aliased glyph mask in a colour with an alpha.");
method("th", "a", "(IIIIIIIZ)V", "drawGlyphTransposedAlpha", "Clips and draws one transposed glyph mask in a colour with an alpha.");
method("th", "a", "(IIIIIIZ)V", "drawGlyphTransposed", "Clips and draws one transposed glyph mask in a colour.");
method("th", "a", "([I[[B)[[B", "remapMasks", "Replaces each non-zero mask value by the grey level of its palette entry.");
method("th", "a", "([I[BIIIIIII)V", "blitGlyphRows", "Row kernel that blends a colour over the target by the glyph coverage.");
method("th", "b", "([I[BIIIIIIII)V", "blitGlyphAlphaRows", "Row kernel that blends a colour over the target by the glyph coverage times an alpha.");
method("th", "a", "([I[BIIIIIIIII)V", "blitGlyphTransposedAlphaRows", "Row kernel that blends a colour by the transposed glyph coverage times an alpha.");
method("th", "a", "([I[BIIIIIIII)V", "blitGlyphTransposedRows", "Row kernel that blends a colour by the transposed glyph coverage.");
method("rn", "a", "(ILua;I)Lak;", "read", "Returns a read request, reusing the data of a pending write with the same key when there is one.");
method("rn", "a", "(Lak;I)V", "enqueue", "Adds a request to the synchronized queue and counts it.");
method("rn", "a", "(ILua;I[B)Lak;", "queueWrite", "Creates a write request with the data and adds it to the queue.");
method("rn", "a", "(B)V", "shutdown", "Flags the worker to stop, wakes it and joins the thread.");
method("ek", "a", "(IIIBIII)Z", "rectContains", "Returns whether a point lies inside a rectangle given by its left, top, width and height.");
// END GENERATED

// These declarations were checked against their owned fields, constructors and
// callers. The independently refactored reference client corroborates shared UI
// roles, but is not a generation input and does not replace the pinned sources:
// lexi-lambda/shattered-plans@ee34e6ca8259b16b8878e5c6360e1c31efa2c53f.
Object.assign(classes, {
  a: ['HitRegion', 'Intrusive node with enabled state and rectangle bounds; hit testing returns itself only when the point is inside.'],
  aa: ['AccountCreationForm', 'Owns username, email/confirmation, password/confirmation, age and opt-in inputs, links to terms/privacy/conduct, and creates the account submission controls.'],
  ab: ['AccountValidationText', 'Retains password length/character rejection messages and the unavailable-email message.'],
  ah: ['ValidationMessageWidget', 'Text widget retaining a ValidationSource, validation sprite and help text; hover/drawing consult validation state.'],
  ao: ['SolidNineSliceFactory', 'Builds nine-slice entries from shared solid-color square sprites and an optional solid center sprite.'],
  be: ['BytePayloadNode', 'IntrusiveNode whose constructor retains a byte array. Unrelated static helpers remain in place.'],
  bg: ['LoginMethodPreference', 'Retains a preference string and saves it in the jagex-last-login-method browser cookie.'],
  bj: ['NameSuggestionsPanel', 'Builds normalized account-name suggestion buttons plus More Suggestions and calls the supplied suggestion listener.'],
  bl: ['BufferedImageRasterBuffer', 'RasterBuffer implemented with a DataBufferInt, DirectColorModel and WritableRaster, painted through its owning Component.'],
  c: ['PolygonSpanIterator', 'Sorts polygon edges, advances their Q16 x intersections by scanline and emits paired left/right endpoints until the clip bottom.'],
  cb: ['DirectByteArrayStorage', 'ByteArrayStorage implementation that positions and fills its java.nio.ByteBuffer with supplied bytes.'],
  cl: ['RasterStateFrame', 'Saved pixel target, dimensions and clip bounds; the raster-state push helper copies the current SoftwareRasterizer values into it.'],
  di: ['FleetTrailPoint', 'Intrusive node created by MapView.updateFleetTrailPoints to retain the interpolated fleet x/y and elevated trail coordinate.'],
  dj: ['WidgetFocusListener', 'FocusableWidget notifies this listener with its current isFocused flag after focus changes.'],
  cd: ['WidgetDragListener', 'DraggableWidget notifies this listener when pointer dragging changes its position.'],
  dr: ['WidgetPointerListener', 'ButtonListener extension notified separately by FocusableWidget.handlePress and handleRelease.'],
  dl: ['NameSuggestionListener', 'NameSuggestionsPanel calls the string callback for a selected name and the no-string callback for More Suggestions.'],
  e: ['AccountFieldValue', 'Retains account-form text and a flag controlling whether that text is included in the next account request; an empty string clears the flag.'],
  'ee$1$CfrPartitionedBody': ['GameTextLoader', 'Generated local loader whose sections decode the game menu, instructions, fleet, diplomacy and victory text resources.'],
  eq: ['ReflectionCheck', 'Retains reflection operation kinds, platform tasks, serialized argument bytes and error/result arrays for a queued check.'],
  fa: ['ValidatedTextInputWidget', 'TextFieldWidget implementing ValidatableWidget; it retains a ValidationSource and notifies/queries it on text and hover changes.'],
  fr: ['DraggableWidget', 'Single-child wrapper that moves with the held pointer, notifies a drag listener and optionally eases back to its saved origin.'],
  he: ['IntNode', 'IntrusiveNode whose constructor stores one integer value.'],
  hh: ['BinaryBitmapFont', 'BitmapFont implementation retaining one byte mask per glyph; its row kernels write solid pixels wherever a mask byte is nonzero.'],
  hn: ['IntList', 'Growable primitive integer array with size, indexed get/set and append operations.'],
  le: ['ByteArrayStorage', 'Abstract holder contract with a setBytes operation implemented using a direct ByteBuffer by DirectByteArrayStorage.'],
  nq: ['BitmapFont', 'DualLinkNode with glyph widths, bearings, kerning and shared text-style state; concrete subclasses implement binary/coverage glyph row drawing.'],
  op: ['HyperlinkListener', 'TextHotspotWidget dispatches the selected link id to this listener; AccountCreationForm opens the corresponding terms/privacy/conduct document.'],
  ts: ['TextHotspotWidget', 'Text widget that hit-tests retained link rectangles and dispatches their ids to its HyperlinkListener.'],
  th: ['CoverageBitmapFont', 'BitmapFont implementation whose glyph kernels blend each destination pixel by its byte coverage and optional global alpha.'],
  'vi$1$CfrPartitionedBody': ['ClientTextLoader', 'Generated local loader whose sections decode shared login, account, menu, membership and subscription text resources.'],
  vm: ['QuickChatMenu', 'Animated menu with per-entry text/shortcut arrays, selected entries and nested QuickChatMenu submenus; its factory consumes QuickChatCategoryDefinition.'],
});

for (const [owner, original, descriptor, to, evidence] of [
  ['bp', 'a', '(Lkg;IIII)V', 'onButtonClicked', 'FocusableWidget.fireAction invokes this callback with the activated widget and pointer/action values.'],
  ['iq', 'a', '(Lvg;IZIB)V', 'paintWidget', 'UiWidget.drawLayer invokes the painter contract to render the widget at its parent origin with its active state.'],
  ['dj', 'a', '(IZLvg;)V', 'onFocusChanged', 'FocusableWidget invokes the listener when gaining or losing focus, passing its focus flag.'],
  ['cd', 'a', '(BILfr;I)V', 'onWidgetDragged', 'DraggableWidget.updateHover invokes the listener after changing the dragged wrapper position.'],
  ['dr', 'a', '(IIIILkg;B)V', 'onPointerReleased', 'FocusableWidget.handleRelease invokes this listener before clearing its held-button state.'],
  ['dr', 'a', '(Lkg;IIIIII)V', 'onPointerPressed', 'FocusableWidget.handlePress invokes this listener after recording the pressed button.'],
  ['op', 'a', '(IIILts;)V', 'onLinkClicked', 'TextHotspotWidget hit testing invokes this callback with the selected retained hyperlink id.'],
  ['dl', 'a', '(ILjava/lang/String;)V', 'onNameSuggested', 'NameSuggestionsPanel invokes this callback with the selected canonicalized name.'],
  ['dl', 'a', '(I)V', 'onMoreSuggestionsRequested', 'NameSuggestionsPanel invokes this callback for its last More Suggestions button.'],
  ['a', 'a', '(III)Z', 'containsPoint', 'Tests enabled state and half-open x/y rectangle bounds.'],
  ['a', 'b', '(III)La;', 'hitTest', 'Returns this hit region when containsPoint succeeds, otherwise null.'],
  ['a', 'a', '(II)I', 'signedBitLength', 'Computes the bit width by staged right shifts, retaining distinct positive, zero and negative cases.'],
  ['ao', 'a', '(BIIII)[Lbi;', 'createSolidNineSlice', 'Shares a light square among top/left/corners, a shadow square among bottom/right entries, and optionally allocates a solid center.'],
  ['bg', 'a', '(BLjava/lang/String;)Z', 'matches', 'Compares the supplied string with the retained login preference value.'],
  ['bg', 'a', '(Ljava/applet/Applet;Z)V', 'saveBrowserPreference', 'Writes the retained value to the jagex-last-login-method cookie with a one-year lifetime.'],
  ['bg', 'a', '(Ljava/lang/String;I)I', 'parseIntegerOrAuto', 'Returns minus one for case-insensitive auto, otherwise delegates to the character-sequence integer parser.'],
  ['bg', 'a', '(II)V', 'buildMenuDividerSprites', 'Builds two-pixel divider sprites with gray/white rows and faded end pixels, restoring the prior raster state.'],
  ['bj', 'a', '([Ljava/lang/String;I)V', 'setSuggestions', 'Normalizes the supplied names and rebuilds the name buttons plus More Suggestions, or clears the current suggestions.'],
  ['bj', 'k', '(I)V', 'resetPolygonScanlineBuckets', 'Resets the scanline bounds/counter and clears or allocates one polygon-edge bucket per raster row.'],
  ['cl', 'a', '(II[IIIIII)V', 'setRasterState', 'Copies the pixel target, dimensions and clip values supplied by the raster-state push helper into this frame.'],
  ['c', 'a', '()Z', 'nextSpan', 'Advances active polygon edges by scanline, sorts intersections and exposes the next left/right span.'],
  ['c', 'a', '(II)V', 'sortEdgesByStartY', 'Partitions four-integer edge records around their start-y value and recursively sorts the two ranges.'],
  ['c', 'b', '(II)V', 'sortActiveEdgesByX', 'Uses adjacent swaps to order active four-integer edge records by their current x intersections.'],
  ['c', 'a', '([III)V', 'appendPolygonEdges', 'Appends directed top-to-bottom edge records from coordinate pairs, skipping horizontal edges and growing the edge array.'],
  ['c', 'c', '()V', 'resetEdges', 'Resets the retained edge-data length to zero.'],
  ['c', 'd', '()V', 'initializeScanlines', 'Sorts edges by start y, initializes Q16 intersections/slopes at the clipped first scanline and resets active cursors.'],
  ['gr', 'a', '(BII)Lbi;', 'createSolidSquare', 'Allocates a square Sprite and fills every pixel with the supplied color.'],
  ['aq', 'a', '(BLbi;)V', 'pushSpriteRaster', 'Pushes the current raster state and installs the supplied sprite pixel target and dimensions.'],
  ['e', 'a', '(B)Ljava/lang/String;', 'text', 'Returns the retained string value.'],
  ['e', 'a', '(I)Z', 'shouldSubmitText', 'Returns the flag tested by the account request writer before it includes this value in the marked-string payload; the constructor clears it for empty text.'],
  ['wh', 'a', '(Z)V', 'pushRasterState', 'Reuses or allocates a RasterStateFrame, copies the complete current raster target/clip and pushes it on the retained stack.'],
  ['wh', 'a', '([Lbi;IIBI)V', 'drawHorizontalSpriteStrip', 'Draws the left/right endcaps, clips the interior and tiles the middle sprite across it, then restores clipping.'],
  ['ee', 'a', '(ILbc;)V', 'loadGameText', 'Constructs and runs the game-specific text loader over the supplied resource archive.'],
  ['ee$1$CfrPartitionedBody', 'runChunk0', '()V', 'loadMenusAndInstructionOverview', 'Loads text_game_name, benefits and menu resources through instruction headings, fleet icons and star-type instruction labels.'],
  ['ee$1$CfrPartitionedBody', 'runChunk1', '()V', 'loadInstructionsAndFleetControls', 'Loads instruction details and gameplay interaction text through fleet-placement tooltips.'],
  ['ee$1$CfrPartitionedBody', 'runChunk2', '()V', 'loadDiplomacyAndVictoryText', 'Loads fleet completion/treaty tooltips, diplomatic actions and victory status resources.'],
  ['vi', 'a', '(Lbc;Z)V', 'loadClientText', 'Constructs and runs the shared login/account/menu/membership text loader over the supplied archive.'],
  ['vi$1$CfrPartitionedBody', 'runChunk0', '()V', 'loadLoginAndAccountRules', 'Loads login error/status and account creation strings through the first rule pillar entries.'],
  ['vi$1$CfrPartitionedBody', 'runChunk1', '()V', 'loadAccountRulesAndMenuText', 'Continues account rules and support messages through menu/introduction/login actions.'],
  ['vi$1$CfrPartitionedBody', 'runChunk2', '()V', 'loadMenuAndMembershipText', 'Loads highscore and main/pause menu actions through membership login requirements.'],
  ['vi$1$CfrPartitionedBody', 'runChunk3', '()V', 'loadSubscriptionText', 'Loads alternate membership/login prompts and subscription prices through the sentence separator.'],
]) method(owner, original, descriptor, to, evidence);

for (const [owner, original, descriptor, to, evidence] of [
  ['bi', 'a', '(IIIIII)V', 'rotateNearest', 'Reviewed inverse fixed-point sprite transform and clipping branches; normalized body exactly matches Pool Sprite.rotateNearest and Kickabout Sprite.rotateNearest.'],
  ['om', 'a', '(IIIIII)V', 'rotateNearest', 'Reviewed the corresponding alpha-sprite transform; normalized body exactly matches the named Pool and Kickabout ArgbSprite implementations.'],
  ['gf', 'a', '(IIIIIIII[II[IIIIIIII)V', 'addRadialGlowScanlines', 'Walks the radial squared-distance recurrence and adds lookup colors with RGB saturation; normalized body exactly matches Pool and Kickabout raster kernels.'],
  ['gf', 'e', '(IIIIII)V', 'fillVerticalGradientAdditive', 'Interpolates each gradient row color and adds it to destination pixels with saturation; normalized body exactly matches Kickabout.'],
  ['gf', 'a', '(I[IIIII)V', 'halveRgbRows', 'Halves RGB channels with the retained 0xfefefe mask over each row, preserving row stride and the unrolled eight-pixel loop.'],
  ['gf', 'b', '(IIII[I)V', 'addRadialGlowQ4', 'Computes clipped bounds and squared-distance recurrences from Q4 center/radius coordinates, then invokes the radial additive scanline kernel.'],
  ['lb', 'a', '([I[I[I[BIII)V', 'buildHuffmanTables', 'Sorts symbols by code length and computes canonical limit/base tables; normalized body exactly matches the reviewed Pool and Kickabout bzip2 helper.'],
  ['nk', 'a', '([I[B[IIIIIIII)V', 'blendPaletteRowsWithAlpha', 'Skips transparent index zero and blends palette colors with the supplied global alpha; normalized body exactly matches Pool and Kickabout.'],
  ['nk', 'b', '([I[B[IIIIIIII)V', 'copyNonzeroPaletteRows', 'Copies nonzero palette indices with four-pixel unrolling and row strides; normalized body exactly matches Pool and Kickabout.'],
  ['nk', 'a', '(III)V', 'drawAlpha', 'Clips the indexed sprite bounds and calls blendPaletteRowsWithAlpha with the requested alpha.'],
  ['om', 'h', '()Lom;', 'copyArgb', 'Allocates an ArgbSprite, copies its dimensions/padding and pixel array; normalized body exactly matches Kickabout ArgbSprite.copyArgb.'],
  ['om', 'h', '(II)V', 'drawMirroredHorizontal', 'Mirrors the padded x offset and reads source rows backward through the alpha-mirrored row kernel.'],
  ['om', 'i', '(II)V', 'drawRotated180', 'Mirrors both padded offsets and combines backward source rows with upward destination row strides.'],
  ['to', 'a', '([FIZ)V', 'decode', 'Decodes eight residue passes using the configured phrasebook and vector codebooks, preserving channel interleaving; normalized body exactly matches Pool VorbisResidue.decode.'],
]) method(owner, original, descriptor, to, evidence);

for (const [owner, original, descriptor, to, evidence] of [
  ['a', 'l', 'I', 'x', 'Subtracts this value from pointer x before testing width.'],
  ['a', 'h', 'I', 'y', 'Subtracts this value from pointer y before testing height.'],
  ['a', 'n', 'I', 'width', 'Half-open horizontal bound used by containsPoint.'],
  ['a', 'm', 'I', 'height', 'Half-open vertical bound used by containsPoint.'],
  ['a', 'k', 'Z', 'enabled', 'Hit testing rejects the region when this flag is false.'],
  ['bg', 'b', 'Ljava/lang/String;', 'value', 'Preference value compared by matches and written to the login-method cookie.'],
  ['c', 'f', '[I', 'edgeData', 'Packed four-integer polygon edges and their active Q16 intersection/slope values.'],
  ['c', 'g', 'I', 'edgeDataLength', 'Number of populated integers in edgeData.'],
  ['c', 'c', 'I', 'activeStart', 'First active edge record after removing completed edges.'],
  ['c', 'd', 'I', 'activeEnd', 'End of active edge records after inserting newly started edges.'],
  ['c', 'b', 'I', 'nextPair', 'Cursor of the next pair of active edge intersections to emit.'],
  ['c', 'h', 'I', 'scanlineY', 'Current polygon scanline, advanced until the clip bottom.'],
  ['c', 'e', 'I', 'spanLeft', 'First Q16 edge intersection shifted to integer x for the emitted span.'],
  ['c', 'a', 'I', 'spanRight', 'Second Q16 edge intersection shifted to integer x for the emitted span.'],
]) field(owner, original, descriptor, to, evidence);

// Shared account controls and their rendering/lifecycle contracts.
Object.assign(classes, {
  b: ['FilledMenuPanel', 'MenuComponent with retained fill and outline colors; rendering fills its rectangle and optionally draws a contrasting border.'],
  bd: ['AlignedMenuLabel', 'MenuLabel subclass that passes its retained horizontal-alignment value to the font paragraph renderer.'],
  bo: ['AccountNoticeDialog', 'Resizing account notice chosen from a supplied category token; it lays out a localized notice and a dismissal button.'],
  ce: ['PasswordInputPainter', 'TextInputPainter subclass that renders one asterisk for every character of the widget text.'],
  cf: ['StatusMessagePanel', 'Dialog content with a font/message, dynamically appended action buttons and retained per-button result codes.'],
  cg: ['OpacityWidget', 'Single-child wrapper that draws directly at alpha 256, skips alpha zero and otherwise renders its child through a temporary sprite with global alpha.'],
  ch: ['RoundedFrameSupport', 'Draws rounded frames using clipped circles, horizontal/vertical edges and restored raster clipping.'],
  cq: ['GuestPlayForm', 'Three-button form offering account creation, going back and Just play; the guest button tooltip explicitly describes playing without logging in.'],
  eh: ['BirthDateConfirmationForm', 'ArrayWidgetGroup containing a validated numeric date input and its submit button.'],
  eo: ['ProgressDialog', 'Resizing dialog with a progress-message label, optional detail text and an animated striped progress widget.'],
  g: ['DateValidatorMarker', 'Empty marker implemented by the date-input validator alongside its TextFieldListener contract.'],
  gj: ['MenuSliderListener', 'VerticalMenuSlider reports its clamped Q16 value through this two-integer callback.'],
  gn: ['StatefulWidgetTheme', 'WidgetTheme with one base WidgetStateStyle and six optional state styles, copied and selected during painting.'],
  hk: ['PaddedContentDialog', 'ContentDialog specialization that supplies its standard content gap and outer padding.'],
  il: ['ContentDialog', 'ResizingDialog that owns an embedded UiWidget, replaces its content and derives animated bounds from content size and padding.'],
  ir: ['DisplayNameForm', 'Owns a validated twelve-character display-name input, submit/back controls and a NameSuggestionsPanel.'],
  ja: ['BirthDateValidator', 'Reads day, zero-based month and year from its date widget; rejects years before 1890, dates less than three years ago and invalid calendar days.'],
  ji: ['DateInputWidget', 'Abstract validated composite input exposing day, month, year, incompleteness and a two-way date-validator attachment.'],
  jl: ['ResizingDialog', 'Dialog with saved initial/target dimensions and frame counters that animates a requested size change.'],
  jn: ['MapGenerationException', 'Checked exception declared by MapGenerator.generate and caught when GameState reads or generates a map.'],
  kr: ['InvalidMapConnectionException', 'Checked exception thrown by map decoding when a Tannhauser Gate is missing a connected endpoint.'],
  lf: ['WidgetDropListener', 'DropTargetWidget notifies this listener when a DraggableWidget is released over its accepted target.'],
  lg: ['ProxyAuthenticationRequiredException', 'IOException thrown by ProxySocketConnector after an HTTP proxy authentication challenge, retaining its challenge text as the message.'],
  lh: ['VerticalMenuSlider', 'MenuComponent with a vertical track/thumb; pointer motion computes a clamped Q16 value and notifies its MenuSliderListener.'],
  lo: ['CombinedTerritory', 'Territory subclass with a deque of constituent territories and combined star traversal.'],
  md: ['StripedProgressWidget', 'UiWidget that builds foreground/background stripe and endcap sprites, retaining progress and animation state for progress dialogs.'],
  mm: ['EmailSyntaxValidator', 'Validator installed on the account form email input; its state/message comes from the email-syntax check helper.'],
  ni: ['CompositeWidgetMarker', 'Empty marker shared by child-owning WidgetContainer, SingleChildWidget and ArrayWidgetGroup.'],
  ns: ['AccountStatusDialog', 'ContentDialog with a StatusMessagePanel, progress widget, result buttons and account-flow-aware close handling.'],
  oj: ['AccountCreationDialog', 'AccountStatusDialog retaining the originating AccountCreationForm and handling account-creation responses and underage notices.'],
  ok: ['ToggleButtonMarker', 'Empty marker implemented by ToggleButton.'],
  pe: ['UnderageAccountInfoPanel', 'Account-creation information panel explaining under-thirteen email handling, with terms/privacy links and a continue button.'],
  pg: ['LabeledChildWidget', 'SingleChildWidget that lays out a supplied child beside a font-rendered label and delegates its tooltip.'],
  qp: ['SpriteStripButtonPainter', 'WidgetTheme that selects active/hover/disabled button colors and draws the retained sprite-strip frame around its text.'],
  ri: ['LoginForm', 'Account form owning identifier/password inputs, login/create/guest/back controls and reconnect/guest-policy flags.'],
  rr: ['TextInputPainter', 'WidgetTheme that adds the focus/input background around the editable text presentation; PasswordInputPainter specializes its displayed text.'],
  tl: ['GameClientShell', 'GameApplet base that owns shared account and resource-network initialization, packet allowlists and connection lifecycle.'],
  vj: ['DropTargetWidget', 'Single-child target that accepts a released DraggableWidget and notifies its WidgetDropListener.'],
  wd: ['NumericDateInputWidget', 'DateInputWidget built from two two-character day/month fields and one four-character year field, supporting both day/month orders.'],
  wk: ['WidgetStateStyle', 'Mutable sprite, text-color, offset and alpha overrides used by each StatefulWidgetTheme rendering state.'],
  wr: ['RoundedFrameMarker', 'Empty marker implemented by the rounded-frame support class.'],
});

for (const [owner, original, descriptor, to, evidence] of [
  ['ji', 'd', '(Z)I', 'day', 'Date-input day contract; the numeric implementation parses the day field or returns minus one on invalid input.'],
  ['ji', 'f', '(B)I', 'monthIndex', 'Date-input zero-based month contract; the numeric implementation parses the month and subtracts one.'],
  ['ji', 'l', '(I)I', 'year', 'Date-input year contract; the numeric implementation parses the four-character year field.'],
  ['ji', 'k', '(I)Z', 'hasIncompleteDate', 'Returns true if any of the day/month/year text fields is null or empty.'],
  ['ji', 'a', '(Lja;I)V', 'setDateValidator', 'Stores the validator and points it back to this date input; the numeric override also installs it as the text-field listener on all three fields.'],
  ['wd', 'a', '(IZLvg;Ljava/lang/String;I)V', 'drawFieldCaption', 'Draws the supplied caption centered above the selected day/month/year subfield.'],
  ['lf', 'a', '(ILvj;Lfr;)V', 'onWidgetDropped', 'DropTargetWidget.handleRelease invokes the target or source listener with the accepted target and released draggable widget.'],
  ['gj', 'a', '(II)V', 'onSliderValueChanged', 'VerticalMenuSlider invokes this callback with its recalculated Q16 thumb value.'],
  ['f', 'b', '(BLvg;)V', 'addChild', 'Appends the supplied UiWidget to the container child deque.'],
  ['f', 'h', '(I)V', 'layoutChildren', 'Traverses child widgets and reapplies each child bounds.'],
  ['o', 'a', '(Lo;B)V', 'copyTo', 'Copies font, padding, alignment, text geometry and style state to another WidgetTheme.'],
  ['o', 'a', '(Lvg;I)I', 'getInnerHeight', 'Returns widget height minus retained top and bottom padding.'],
  ['o', 'b', '(ZLvg;)Ljava/lang/String;', 'getDisplayText', 'Returns the widget text on the valid guard path; PasswordInputPainter overrides it with asterisks.'],
  ['w', 'a', '(III)V', 'drawFrame', 'Dialog frame-drawing contract implemented by resizing/content/progress dialogs.'],
  ['jl', 'b', '(IIII)V', 'resizeAnimated', 'Stores current and target dialog dimensions and resets the resize timer, or centers immediately for a nonpositive duration.'],
  ['jl', 'g', '(B)V', 'onResizeFinished', 'Completion hook called after the resize timer is forced or advances to its target dimensions.'],
  ['jl', 'n', '(I)V', 'finishAnimations', 'Forces the target size, clears the resize counter and invokes the resize-completion hook; ContentDialog also finishes its pending content transition.'],
  ['il', 'a', '(ILvg;)V', 'installContent', 'Unlinks the old opacity wrapper, positions and wraps the new content, appends the wrapper and clears pending content.'],
  ['il', 'b', '(Lvg;I)V', 'setContent', 'Stores replacement content and advances the fade/resize/content transition state.'],
  ['il', 'h', '(B)V', 'releaseDialogStatics', 'Releases the retained content-dialog sprite and text resources, retaining the original guard branch.'],
  ['gn', 'a', '(II)Lwk;', 'newStateStyle', 'Allocates a new WidgetStateStyle, assigns it to the selected state slot and returns it.'],
  ['gn', 'a', '(B[Lbi;)V', 'setAllStateSprites', 'Assigns the supplied nine-slice sprite array to every non-null state style.'],
  ['gn', 'a', '(ILbi;)V', 'setAllStateOverlaySprite', 'Assigns the supplied overlay sprite to every non-null state style.'],
  ['gn', 'a', '([Lbi;II)V', 'setStateSprites', 'Allocates a missing state style and assigns its sprite array.'],
  ['gn', 'a', '(Lgn;ZI)V', 'copyTo', 'Copies the base WidgetTheme and either clones each state style or shares the state-style references according to the supplied choice.'],
  ['wk', 'a', '(BI)Lwk;', 'setTextColor', 'Stores the text color passed to the font renderer by paintStyle and returns this style.'],
  ['wk', 'a', '(II)Lwk;', 'setShadowColor', 'Stores the shadow color passed to the font renderer by paintStyle and returns this style.'],
  ['wk', 'a', '(IB)Lwk;', 'setOffsetX', 'Stores the horizontal image/text offset used by paintStyle and returns this style.'],
  ['wk', 'a', '(IZ)Lwk;', 'setOffsetY', 'Stores the vertical image/text offset used by paintStyle and returns this style.'],
  ['wk', 'a', '(ZI)Lwk;', 'setFlushBeforeApply', 'Controls whether applyTo first paints and clears the accumulated style before merging this style.'],
  ['wk', 'a', '(Lvg;Lwk;Lgn;III)V', 'applyTo', 'Optionally flushes the accumulator, then merges each explicitly set sprite/color/offset/alpha override into it.'],
  ['wk', 'a', '(IZLvg;ILgn;)V', 'paintStyle', 'Draws the frame and optional overlay sprite, then renders the displayed text with the accumulated state colors, offsets and alpha.'],
  ['cf', 'a', '(Lko;ILjava/lang/String;)Lkg;', 'appendButton', 'Creates a sprite-strip button below the status message, increases panel height, adds the child and returns it.'],
  ['cf', 'a', '(Ljava/lang/String;BI)V', 'addActionButton', 'Extends the button list, appends the supplied label and stores its action/result code.'],
  ['cf', 'b', '(IZ)V', 'growButtonList', 'Grows the button/result arrays to the requested count and preserves every previously retained entry.'],
  ['bo', 'a', '(Lko;Ljava/lang/String;I)Lkg;', 'appendButton', 'Appends a sprite-strip button below the account notice and refreshes dialog bounds.'],
  ['bo', 'f', '(Z)V', 'dismiss', 'Clears the active-dialog flag when dismissal is enabled.'],
  ['eo', 'a', '(ZLjava/lang/String;IF)V', 'updateProgress', 'Updates status text and scaled progress and selects waiting/determinate progress colors and animation.'],
  ['eo', 'p', '(I)V', 'enableDeterminateProgress', 'Enables determinate progress and disables the progress-widget animation.'],
  ['ns', 'i', '(B)V', 'closeStatusDialog', 'Closes an active status dialog and invokes the appropriate retained account-flow return action.'],
  ['ns', 'p', '(I)V', 'showDismissibleMessage', 'Changes the progress widget colors, builds the failure/message panel and appends its acknowledgement button.'],
  ['ir', 'a', '(B)V', 'submitDisplayName', 'If the display-name input is valid, forwards its current text to the display-name request helper.'],
  ['ir', 'a', '(Lki;B)Z', 'isFieldValid', 'Accepts fields without a validator and otherwise requires the shared valid validation state.'],
  ['ir', 'k', '(I)Z', 'isFormValid', 'Checks the retained display-name input through isFieldValid.'],
  ['mm', 'f', '(I)V', 'showDisplayNameForm', 'Closes the retained account status dialog, creates DisplayNameForm and installs it in the current content dialog.'],
  ['ce', 'a', '(Ljava/lang/String;Ljava/lang/String;B)V', 'showLoginForm', 'Closes a retained status dialog, creates LoginForm with the supplied credentials and installs it in the account content dialog.'],
  ['ce', 'a', '(Ljava/applet/Applet;Z)V', 'setLegacyStatusFlag', 'Sets the in-memory host flag and writes the tuhstatbut session cookie with the retained rvnadlm value.'],
  ['cg', 'e', '(Z)Lib;', 'createMouseWheelHandler', 'Reflectively constructs MouseWheelHandler and returns null when it cannot be loaded.'],
  ['cg', 'i', '(I)V', 'popLegacyRasterState', 'Pops the legacy parallel-array raster stack and restores the pixel target, dimensions and clip bounds.'],
  ['cg', 'j', '(I)V', 'releaseOpacityWidgetStatics', 'Releases the retained static frame, UI, text and temporary builder state.'],
  ['cg', 'a', '(ILbi;)[Lbi;', 'centerOnlyNineSlice', 'Creates a nine-slot sprite array with only the center slot populated.'],
]) method(owner, original, descriptor, to, evidence);

for (const [owner, original, descriptor, to, evidence] of [
  ['ji', 'H', 'Lja;', 'dateValidator', 'Validator retained by DateInputWidget and attached back to the input.'],
  ['ja', 'm', 'Lji;', 'input', 'Date input read by validation, error-message and incompleteness queries.'],
  ['wd', 'O', 'Lgo;', 'dayField', 'Parsed unchanged by day().'],
  ['wd', 'M', 'Lgo;', 'monthField', 'Parsed and decremented by monthIndex().'],
  ['wd', 'R', 'Lgo;', 'yearField', 'Four-character text field parsed by year().'],
  ['cg', 'J', 'I', 'alpha', 'Opacity drawLayer skips zero, draws directly at 256 and otherwise passes this value to Sprite.drawAlpha.'],
  ['gn', 'C', '[Lwk;', 'stateStyles', 'Six state-specific style slots copied and selected while painting.'],
  ['gn', 'z', 'Lwk;', 'baseStyle', 'Base accumulated style used before state-specific overrides are applied.'],
  ['wk', 'g', 'Lbi;', 'overlaySprite', 'Optional sprite drawn on top of the nine-slice frame.'],
  ['wk', 'h', '[Lbi;', 'frameSprites', 'Nine-slice sprite array passed to the frame rasterizer.'],
  ['wk', 'c', 'I', 'textColor', 'Foreground color passed to the font renderer.'],
  ['wk', 'e', 'I', 'shadowColor', 'Shadow color passed to the font renderer.'],
  ['wk', 'i', 'I', 'offsetX', 'Horizontal sprite/text offset; Integer.MIN_VALUE denotes an unset text offset.'],
  ['wk', 'j', 'I', 'offsetY', 'Vertical sprite/text offset; Integer.MIN_VALUE denotes an unset text offset.'],
  ['wk', 'd', 'I', 'alpha', 'Text alpha override; Integer.MIN_VALUE selects full alpha 256.'],
  ['wk', 'f', 'Z', 'flushBeforeApply', 'Makes applyTo draw and reset its accumulator before merging overrides.'],
]) field(owner, original, descriptor, to, evidence);

// Protocol records are named from both their writers and response handlers.
// Static helpers remain with their original owners, including mixed-purpose
// obfuscator holders; no source is moved or replaced by a reference client.
Object.assign(classes, {
  ae: ['HighscoreResponseSupport', 'Decodes highscore names, account ids and per-entry integer columns, matches pending query/submission records and unlinks acknowledged requests.'],
  aq: ['IntValueWriteRequest', 'Pending integer-value write matched by a one-byte category and signed-smart key in the LR response handler.'],
  cr: ['UniformNineSliceFactory', 'Creates a nine-slice array sharing a single solid square for all border entries and a separate solid center.'],
  dd: ['ChatMessageFactory', 'Constructs private or targeted outgoing chat messages from text, recipient and message-kind arguments.'],
  de: ['StringNode', 'IntrusiveNode whose constructor retains one String; name-list searches compare that string case-insensitively.'],
  fg: ['AccountConnectionPhase', 'Identity-valued connection-phase markers compared with the active network phase by packet dispatch and account connection code.'],
  gb: ['ServerIntArrayRequest', 'Queued request completed by the A1 response handler with an eight-integer result, completion flag and a flag for default data.'],
  gq: ['QuickChatParameterType', 'Quick-chat parameter descriptor with a wire id and a retained configuration-word count; category decoding uses that count for parameter arrays.'],
  gr: ['PlayerRankingRequest', 'Queued ranking request with category and row limit, completed with two name tables and four integer columns per row plus the local player values.'],
  hc: ['MeshMaterial', 'Material table record whose retained 24-bit RGB color is used by the lit mesh triangle renderer.'],
  hd: ['IntroTextLine', 'IntrusiveNode containing a rendered intro text sprite, a blurred glow sprite and a staggered animation counter.'],
  ie: ['SpriteMaskEffects', 'Clips a sprite mask against the software raster and darkens destination pixels by each mask byte.'],
  ih: ['AccountNoticeKind', 'Identity-valued notice markers select the account message and layout in AccountNoticeDialog.'],
  ik: ['MutableIntPairNode', 'IntrusiveNode with two integer values assigned together by its instance setter.'],
  jr: ['HighscoreQueryRequest', 'Pending highscore query identified by a short key, retaining maximum rows and integer-column count consumed by the response decoder.'],
  ld: ['ByteArrayReadRequest', 'Queued byte-array read completed by the checksummed data response handler, which fills its data and completion flag.'],
  ll: ['BrowserJavaScriptBridge', 'Wraps the applet JSObject window eval and call operations, with and without an argument array.'],
  lq: ['FourIntSubmissionRequest', 'Queued checksummed submission record whose writer sends two byte selectors followed by four integer values.'],
  qf: ['SoundEffectDefinition', 'Holds a decoded PcmSample and the default playback value passed to the SoundPlayback factory.'],
  rk: ['IntArrayReadRequest', 'Pending LR integer-array read whose response packs little-endian bytes into its retained result array before unlinking the request.'],
  sk: ['DelayedServerPacket', 'Queued inbound packet retaining its delivery deadline, opcode and copied payload for simulated network latency.'],
  sr: ['ModelMesh', 'Mesh vertex coordinates, face/material arrays and cached bounds, with translation and rational per-axis scaling operations.'],
  wc: ['MeshMaterialResources', 'Owns the material table used by the mesh renderer and an additive sprite-wipe helper used by the intro.'],
  wj: ['HighscoreSubmissionRequest', 'Checksummed highscore submission with a short request id, two further short selectors, four integer values and a counted integer array; the highscore response acknowledges its id.'],
});

for (const [owner, original, descriptor, to, evidence] of [
  ['ae', 'a', '(B)V', 'readHighscoreResponse', 'Reads highscore query tables or submission acknowledgements and unlinks the matching pending request; invalid responses take the protocol-error path.'],
  ['ae', 'a', '(I)[I', 'newEightIntArray', 'Allocates a zeroed eight-integer result used by ServerIntArrayRequest decoding.'],
  ['ae', 'a', '(Ljava/awt/Component;I)V', 'detachKeyboardInput', 'Removes the shared key and focus listeners from the component and resets the retained key index.'],
  ['ae', 'b', '(B)V', 'snapshotMouseInput', 'Under the mouse input lock, copies live pointer/button state into the current tick snapshot and clears consumed press state.'],
  ['ae', 'c', '(I)Lvk;', 'getSharedPcmMixer', 'Returns the retained PcmStreamMixer on the valid guard path.'],
  ['aq', 'a', '(II)Lgq;', 'findQuickChatParameterType', 'Enumerates quick-chat parameter descriptors and returns the one with the requested wire id.'],
  ['cr', 'a', '(IIII)[Lbi;', 'createUniformNineSlice', 'Shares one solid square across the nine entries, then replaces the center with a separately colored square.'],
  ['fg', 'a', '(Ljava/lang/String;B)Lro;', 'validateDomainName', 'Rejects empty/overlong names, splits dot-separated labels, validates each label and then validates the final domain suffix.'],
  ['gb', 'a', '(BLjava/lang/CharSequence;)Z', 'isValidAccountName', 'Checks account-name length/separator normalization and requires every source character to satisfy the account-name character predicate.'],
  ['gq', 'a', '(Ljava/lang/CharSequence;ZI)Z', 'hasValidNameStructure', 'Checks one-to-twelve-character length, successful normalization, no leading/trailing separators and optionally no adjacent separators.'],
  ['gq', 'a', '([Lln;ILob;)Lln;', 'readStarReference', 'Reads an unsigned star id, returns null for 255, otherwise looks up that star in the supplied array.'],
  ['gq', 'b', '(I)V', 'resetIntroParticlesAndText', 'Resets the retained intro particle counters and brightness, then clears the intro text-line deque.'],
  ['gq', 'd', '(I)Lbi;', 'createFirstDecodedSprite', 'Expands the first decoded indexed pixel array through the palette, constructs its Sprite with decoded bounds and releases decoder state.'],
  ['gr', 'a', '(II[II)V', 'drawStippledPolygonAlpha', 'Scan-converts polygon edges and alpha blends one pixel every eight columns with a scanline-dependent diagonal stipple offset.'],
  ['hc', 'a', '(Z)Lsi;', 'findFirstEnabledQuickChatPhrase', 'Scans phrase definitions by id until the enabled flag is found; returns null when lookup throws IllegalArgumentException.'],
  ['hc', 'a', '(III)Llp;', 'createHeadingWithDividers', 'Creates a MenuList with a centered heading and white two-pixel divider sprites on each side, restoring the raster afterward.'],
  ['hd', 'a', '(I)V', 'drawIntroGalaxyLayers', 'Draws the scrolling tinted background layers, fades and radial particle glows using the intro frame counter.'],
  ['hd', 'a', '(II)Lld;', 'requestByteArray', 'Creates a ByteArrayReadRequest, appends it to the pending read queue and sends the read selector.'],
  ['ie', 'a', '(Lbi;II)V', 'darkenThroughSpriteMask', 'Clips the mask bounds against the current raster and invokes the darkening row kernel.'],
  ['ie', 'a', '([I[IIIIIIII)V', 'darkenSpriteMaskPixels', 'Multiplies destination RGB by 256 minus each nonzero mask low byte, preserving row strides.'],
  ['ik', 'a', '(IBI)V', 'setPair', 'Assigns the supplied first and second integer values to this node on the valid guard path.'],
  ['ik', 'a', '([IIB)[I', 'sortedIndices', 'Insertion-sorts indices by the corresponding input values, returning a stable ascending index permutation.'],
  ['ks', 'a', '(ILwj;I)V', 'queueHighscoreSubmission', 'Adds the record to the pending highscore-submission deque and sends its checksummed payload.'],
  ['ld', 'd', '(I)V', 'advanceClosingIntroText', 'Queues the final two intro text lines on the first tick and advances to intro state five at tick 950.'],
  ['sr', 'a', '(I)V', 'invalidateBounds', 'Clears the cached-bounds flag after a vertex transform.'],
  ['sr', 'a', '(IIII)V', 'translateVertices', 'Adds the supplied per-axis offsets to every vertex and invalidates cached bounds.'],
  ['sr', 'a', '(IIIII)V', 'scaleVertices', 'Scales each coordinate by its supplied axis numerator divided by a common denominator, then invalidates bounds.'],
  ['sr', 'a', '(Z)V', 'calculateBounds', 'When bounds are invalid, scans all vertices for per-axis minima/maxima and caches them.'],
  ['wc', 'a', '(IIILbi;II)V', 'drawAdditiveSpriteWipe', 'Draws the revealed sprite interior additively, then a 128-column alpha gradient at the advancing edge and restores full clipping.'],
  ['wj', 'a', '(IILlq;)V', 'sendFourIntSubmission', 'Writes a variable-length packet containing the record selectors and four integer values, followed by a checksum and patched length.'],
  ['eg', 'a', '(ILwj;Z)V', 'sendHighscoreSubmission', 'Serializes the request id/selectors, four integer values and counted integer array, then appends the checksum and packet length.'],
  ['uf', 'a', '(Lgr;IZ)V', 'sendPlayerRankingRequest', 'Writes the packet opcode, ranking category and requested row limit.'],
  ['vs', 'a', '(BI)Lgb;', 'requestServerIntArray', 'Allocates and enqueues a ServerIntArrayRequest and sends the corresponding request selector.'],
  ['vs', 'a', '(IB)V', 'resendIntArrayAndSubmissionRequests', 'Walks both pending queues and retransmits the four-integer submissions and integer-array read requests.'],
  ['gd', 'a', '(Llq;II)V', 'queueFourIntSubmission', 'Enqueues the submission record then calls its checksummed packet writer.'],
  ['r', 'a', '(B)V', 'readPlayerRankingResponse', 'Matches the ranking category, decodes player statistics, builds both ranking tables and completes/unlinks the request.'],
  ['ej', 'd', '(I)V', 'readIntValueResponse', 'Decodes an LR write acknowledgement by category/key or fills a queued integer-array read in little-endian byte order.'],
  ['gf', 'a', '(IIIIIIIII[II[IIII)Z', 'addRadialGlowRowSegment', 'Saturating-adds radial lookup colors along one strided span; returns true if the radius lookup exceeds the table.'],
  ['gf', 'd', '()V', 'releaseRasterScratch', 'Releases both retained raster scratch arrays.'],
  ['ef', 'a', '(CZ)Z', 'isAsciiAlphanumeric', 'Tests the ASCII digit and upper/lower-case letter ranges on the valid guard path.'],
  ['hq', 'a', '(IC)Z', 'isAsciiLetter', 'Accepts only the ASCII upper- and lower-case letter ranges.'],
  ['jc', 'a', '(IB)V', 'setIntroState', 'Stores the next intro state, marks the transition pending and switches the music track when entering state one.'],
  ['jc', 'a', '(ILbc;)V', 'predecodeLogoAudio', 'Loads the packed Vorbis setup and logo audio resource and fully decodes the logo sample.'],
  ['qf', 'a', '(BILjava/util/Random;)I', 'randomBelow', 'Delegates to the bounded Random helper used for generated star names.'],
  ['qf', 'a', '(B)V', 'initializeIntro', 'Resets intro timers/state, creates the text deque, selects the intro font and starts the intro music/animation initialization.'],
]) method(owner, original, descriptor, to, evidence);

for (const [owner, original, descriptor, to, evidence] of [
  ['aq', 'm', 'I', 'category', 'The LR response matches this against its one-byte category.'],
  ['aq', 'l', 'I', 'entryKey', 'The LR response matches this against its signed-smart entry key.'],
  ['gb', 'k', '[I', 'values', 'A1 decoding fills the integer-array result or allocates its zeroed default.'],
  ['gb', 'j', 'Z', 'completed', 'Initially false; both successful and default-data responses set it true.'],
  ['gb', 'l', 'Z', 'usingDefaultData', 'Successful data decoding clears it; a missing-data response retains true and allocates the default array.'],
  ['gb', 'h', 'I', 'firstValue', 'Response decoding stores result-array element zero here.'],
  ['gq', 'c', 'I', 'wireId', 'The quick-chat parameter lookup compares this with the decoded type id.'],
  ['gq', 'e', 'I', 'configurationWordCount', 'QuickChatCategoryDefinition allocates and reads this many unsigned-short configuration words.'],
  ['gr', 'k', 'I', 'category', 'Written as the ranking category and matched against the response category byte.'],
  ['gr', 'j', 'I', 'maxRows', 'Bounds the returned name tables and four-column integer rows.'],
  ['gr', 'q', 'Z', 'completed', 'Set true by the ranking response after the tables have been decoded.'],
  ['gr', 'n', '[[Ljava/lang/String;', 'rankedNames', 'Two ranking lists of decoded player names.'],
  ['gr', 'm', '[[I', 'rankedValues', 'Two ranking lists with four integer values per player row.'],
  ['hc', 'a', 'I', 'color', 'Material decoding retains a 24-bit value and the triangle renderer splits it into RGB lighting channels.'],
  ['hd', 'i', 'Lbi;', 'textSprite', 'Constructor draws the intro line onto this sprite.'],
  ['hd', 'o', 'Lbi;', 'glowSprite', 'Constructor expands the text sprite by six pixels, blurs it and adjusts the glow pixels.'],
  ['hd', 'h', 'I', 'animationTick', 'Initialized to the negative per-line start delay and advanced by the intro text animator.'],
  ['ik', 'i', 'I', 'firstValue', 'First value assigned by setPair.'],
  ['ik', 'k', 'I', 'secondValue', 'Second value assigned by setPair.'],
  ['jr', 'j', 'I', 'requestId', 'Highscore response matches this against its unsigned-short request identifier.'],
  ['jr', 'i', 'I', 'maxRows', 'Bounds each of the three highscore result tables.'],
  ['jr', 'k', 'I', 'columnCount', 'Number of integer columns read for each returned highscore entry.'],
  ['ld', 'o', '[B', 'data', 'Filled from the byte-array response after its checksum is verified.'],
  ['ld', 'l', 'Z', 'completed', 'Set true after the checksummed byte-array response has been accepted.'],
  ['qf', 'f', 'Lkk;', 'sample', 'Decoded sample forwarded to the SoundPlayback factory.'],
  ['qf', 'a', 'I', 'playbackValue', 'Default integer argument forwarded with the sample to the SoundPlayback factory.'],
  ['rk', 'i', '[I', 'values', 'The LR read response accumulates little-endian payload bytes into this array.'],
  ['sk', 'l', 'J', 'deliveryDeadline', 'Packet polling delays delivery until the current monotonic time exceeds this value.'],
  ['sk', 'j', 'I', 'opcode', 'Packet polling restores this as the current inbound opcode.'],
  ['sk', 'h', '[B', 'payload', 'A copy of the inbound bytes, restored into the packet reader on delivery.'],
  ['sr', 'd', 'Z', 'boundsValid', 'calculateBounds tests/sets it and vertex transforms clear it.'],
  ['sr', 'x', 'S', 'vertexCount', 'Bounds the coordinate-transform and bounds-scan loops.'],
  ['sr', 'w', '[S', 'vertexX', 'First coordinate translated/scaled and scanned for the first axis bounds.'],
  ['sr', 'z', '[S', 'vertexY', 'Second coordinate translated/scaled and scanned for the second axis bounds.'],
  ['sr', 'f', '[S', 'vertexZ', 'Third coordinate translated/scaled and scanned for the third axis bounds.'],
  ['sr', 'k', 'I', 'minX', 'Minimum of vertexX calculated by the bounds scan.'],
  ['sr', 'O', 'I', 'maxX', 'Maximum of vertexX calculated by the bounds scan.'],
  ['sr', 'j', 'I', 'minY', 'Minimum of vertexY calculated by the bounds scan.'],
  ['sr', 't', 'I', 'maxY', 'Maximum of vertexY calculated by the bounds scan.'],
  ['sr', 'E', 'I', 'minZ', 'Minimum of vertexZ calculated by the bounds scan.'],
  ['sr', 'r', 'I', 'maxZ', 'Maximum of vertexZ calculated by the bounds scan.'],
  ['wc', 'a', '[Lhc;', 'materials', 'The mesh renderer indexes this material table using the face material index.'],
  ['wj', 'h', 'I', 'requestId', 'Highscore submission writes this as a short and its response matches that same id.'],
  ['wj', 'i', '[I', 'extraValues', 'Highscore submission writes the length and each integer of this array.'],
]) field(owner, original, descriptor, to, evidence);

export const config = {
  game: 'shatteredplans', version: 1, sourceCommit: '00063eedf75f90a699c7bf4dca0427b76a05411f', classes, members,
  verifyCore: async () => ({status: 'not-run', note: 'Naming-only pass; no gameplay core fixtures.'}),
  workflowFiles: ['build-shatteredplans-rules.mjs', 'reproduce-shatteredplans.mjs', 'reviewed-game.mjs',
    'pinned-compiler.mjs', 'game-export.mjs', 'compilation-stubs.mjs', 'naming-coverage.mjs'],
  readingGuide(rules, mapping) {
    const coverage = namingCoverage(mapping);
    return ['# Reading Shattered Plans', '',
      'This directory is the single published Java tree. Reproducible rules live in dekobloko-work/readable; the reverse dictionary is ../../decompilation/shatteredplans-naming.json.', '',
      `Resolved declarations: ${coverage.namedClasses}/${coverage.classes} classes and ${coverage.namedMethods}/${coverage.methods} methods have readable names; ${coverage.constructors} constructors follow their class names.`,
      `Remaining: ${coverage.unresolvedClasses.length} opaque class names and ${coverage.unresolvedMethods.length} opaque method names. ${coverage.complete ? 'All resolved class and method declarations have readable names.' : 'The complete naming goal is still in progress.'}`, '',
      'Audit with `node readable/naming-coverage.mjs shatteredplans` in dekobloko-work; it exits unsuccessfully while opaque names remain.', '',
      'Start at `ShatteredPlansClient`, `GameSession` and `GameState`. `Player`, `Star`, `Territory`, fleet orders, map generators and victory checkers describe gameplay; `TaskAi` allocates fleets to attack, defense and garrison tasks.', '',
      'The obfuscator moved unrelated static helpers between owners. Class names describe retained instance roles; static helper names describe their own behavior without relocating code.', '',
      'Regeneration compiles the complete raw and renamed sources and verifies resolved bindings, overrides, labels and class-name literals. Full gameplay, native interfaces and multiplayer behavior have not been verified by this naming workflow.', '',
      `Decompiler source commit: ${rules.generators.javaTools.commit}.`, ''].join('\n');
  },
};

// Reproducible, source-reviewed additions;existing aliases are retained.
const supplementalNames = JSON.parse(fs.readFileSync(new URL('./shatteredplans-names.json', import.meta.url), 'utf8'));
if (supplementalNames.schema !== 1 || supplementalNames.game !== 'shatteredplans') throw new Error('Invalid Shattered Plans supplemental names');
for (const [owner, to, evidence] of supplementalNames.classes) {
  if (classes[owner] && classes[owner][0] !== to) throw new Error('Conflicting class name: ' + owner);
  classes[owner] = [to, evidence];
}
for (const [owner, original, descriptor, to, evidence] of supplementalNames.methods) {
  const id = `M:${owner}.${original}${descriptor}`;
  // Correct the former phrase alias while accepting the retained legacy candidate.
  const correctedCategoryLookup = id === 'M:hc.a(Z)Lsi;' && members[id]?.to === 'findFirstEnabledQuickChatPhrase' && to === 'findFirstEnabledQuickChatCategory';
  if (members[id] && members[id].to !== to && !correctedCategoryLookup) throw new Error('Conflicting method name: ' + id);
  method(owner, original, descriptor, to, evidence);
}
if (supplementalNames.fields.length !== 0) throw new Error('This supplemental scope does not rename fields');
config.workflowFiles.push('shatteredplans-names.json');

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const rules = buildReviewedManifest(config), file = path.join(workflowRoot, 'shatteredplans-rules.json');
    const bytes = JSON.stringify(rules, null, 2) + '\n';
    if (process.argv.includes('--check')) {
      if (fs.readFileSync(file, 'utf8') !== bytes) throw new Error('Shattered Plans rules differ from regeneration');
    } else fs.writeFileSync(file, bytes);
    console.log(JSON.stringify({rules: rules.renames.length, reviewedClasses: Object.keys(classes).length, check: process.argv.includes('--check')}));
  } catch (error) {console.error(error.stderr?.toString() || error.stack); process.exitCode = 1;}
}
