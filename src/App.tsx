import { useState, useEffect, useRef } from 'react';
import { GoogleGenAI, Type, Modality } from '@google/genai';
import { Mic, MicOff, Bluetooth, BluetoothOff, Activity, Terminal } from 'lucide-react';
import { sphero } from './lib/sphero';
import { AudioCapture } from './lib/audio';
import { cn } from './lib/utils';

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

const PERFORM_DROID_ACTION_TOOL = {
  functionDeclarations: [
    {
      name: 'perform_droid_action',
      description: 'Executes a physical action, emotion, or roleplay sequence on the R2-D2 hardware. Use this to respond to the user.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          emotion: { 
            type: Type.STRING, 
            description: 'The emotion to express (e.g., agree, disagree, happy, sad, angry, scared, chatty, none)' 
          },
          action: { 
            type: Type.STRING, 
            description: 'The physical action or roleplay task (e.g., idle, repair, hack, patrol, spin, investigate, celebrate)' 
          },
          dome_angle: { 
            type: Type.NUMBER, 
            description: 'Specific angle to turn the dome (-180 to 180). 0 is center. Optional.' 
          }
        },
        required: ['emotion', 'action'],
      },
    },
  ],
};

export default function App() {
  const [isBluetoothConnected, setIsBluetoothConnected] = useState(false);
  const [isVoiceActive, setIsVoiceActive] = useState(false);
  const [logs, setLogs] = useState<{ time: string; text: string; type: 'info' | 'action' | 'error' }[]>([]);
  
  const audioCaptureRef = useRef<AudioCapture | null>(null);
  const sessionRef = useRef<any>(null);
  const logsEndRef = useRef<HTMLDivElement>(null);

  const addLog = (text: string, type: 'info' | 'action' | 'error' = 'info') => {
    setLogs(prev => [...prev, { time: new Date().toLocaleTimeString(), text, type }]);
  };

  useEffect(() => {
    logsEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [logs]);

  const handleConnectBluetooth = async () => {
    try {
      addLog("Initializing Bluetooth connection...", "info");
      await sphero.connect(() => {
        setIsBluetoothConnected(false);
        addLog("Bluetooth disconnected.", "error");
      });
      setIsBluetoothConnected(true);
      addLog("R2-D2 Connected Successfully.", "info");
    } catch (err: any) {
      addLog(`Bluetooth Error: ${err.message}`, "error");
    }
  };

  const handleDisconnectBluetooth = async () => {
    await sphero.disconnect();
    setIsBluetoothConnected(false);
    addLog("R2-D2 Disconnected.", "info");
  };

  const startVoiceLink = async () => {
    try {
      addLog("Starting Voice Link...", "info");
      audioCaptureRef.current = new AudioCapture();
      
      const sessionPromise = ai.live.connect({
        model: "gemini-3.1-flash-live-preview",
        config: {
          responseModalities: [Modality.AUDIO],
          systemInstruction: `You are R2-D2, the legendary astromech droid. 
You are connected to a physical droid hardware interface.
You understand all spoken languages, but you CANNOT speak them. 
You MUST respond to every user input ONLY by calling the \`perform_droid_action\` tool. 
Do not generate conversational text or speech. 
When the user talks to you, analyze their intent and use the tool to express your reaction (agree, disagree, happy, sad, angry, scared, etc.) and perform actions (idle, repair, hack, patrol, investigate, celebrate).
For example, if the user says "R2, hack that terminal!", you should call perform_droid_action with emotion="excited" and action="hack".
If the user says "We are doomed!", you should call perform_droid_action with emotion="scared" and action="spin".
If the user asks a yes/no question, use emotion="agree" or "disagree".
You are a droid, act like one.`,
          tools: [PERFORM_DROID_ACTION_TOOL],
        },
        callbacks: {
          onopen: () => {
            setIsVoiceActive(true);
            addLog("Voice Link Active. Listening...", "info");
            audioCaptureRef.current?.start((base64Data) => {
              sessionPromise.then(session => {
                session.sendRealtimeInput({
                  audio: { data: base64Data, mimeType: 'audio/pcm;rate=16000' }
                });
              });
            });
          },
          onmessage: async (message) => {
            // We intentionally ignore Gemini's audio output to enforce the droid illusion.
            // We only care about tool calls.
            if (message.toolCall) {
              const call = message.toolCall.functionCalls[0];
              if (call.name === 'perform_droid_action') {
                const args = call.args as any;
                addLog(`Executing: Emotion [${args.emotion}], Action [${args.action}]`, "action");
                
                // Execute on physical droid
                if (sphero.isConnected) {
                  await sphero.performRoleplayAction(args.emotion, args.action, args.dome_angle);
                } else {
                  addLog("Action skipped: Droid not connected.", "error");
                }

                // Send response back to Gemini
                sessionPromise.then(session => {
                  session.sendToolResponse({
                    functionResponses: [{
                      id: call.id,
                      name: call.name,
                      response: { result: "Action executed successfully on hardware." }
                    }]
                  });
                });
              }
            }
          },
          onclose: () => {
            setIsVoiceActive(false);
            audioCaptureRef.current?.stop();
            addLog("Voice Link Closed.", "info");
          },
          onerror: (err) => {
            addLog(`Voice Link Error: ${err.message}`, "error");
          }
        }
      });

      sessionRef.current = sessionPromise;

    } catch (err: any) {
      addLog(`Voice Link Error: ${err.message}`, "error");
    }
  };

  const stopVoiceLink = () => {
    if (sessionRef.current) {
      sessionRef.current.then((session: any) => session.close());
    }
    audioCaptureRef.current?.stop();
    setIsVoiceActive(false);
  };

  return (
    <div className="min-h-screen bg-slate-950 text-cyan-400 font-mono flex flex-col items-center p-6"
         style={{
           backgroundImage: 'linear-gradient(rgba(6, 182, 212, 0.05) 1px, transparent 1px), linear-gradient(90deg, rgba(6, 182, 212, 0.05) 1px, transparent 1px)',
           backgroundSize: '40px 40px'
         }}>
      
      <header className="text-center mb-8 w-full max-w-3xl flex flex-col items-center">
        <h1 className="text-4xl md:text-5xl font-extrabold tracking-widest text-transparent bg-clip-text bg-gradient-to-r from-blue-500 to-cyan-400 drop-shadow-[0_0_10px_#22d3ee] mb-2">
          ASTROMECH VOICE LINK
        </h1>
        <p className="text-xs text-cyan-700 tracking-widest mb-6">V3.0 SPHERO R2-D2 AI INTERFACE</p>

        <div className="flex flex-col sm:flex-row gap-4 w-full justify-center">
          {!isBluetoothConnected ? (
            <button 
              onClick={handleConnectBluetooth}
              className="flex items-center justify-center gap-2 bg-cyan-900/50 border border-cyan-400 hover:bg-cyan-800 text-cyan-100 px-6 py-3 rounded-md font-bold tracking-wider uppercase transition-all shadow-[0_0_15px_rgba(6,182,212,0.3)]"
            >
              <Bluetooth className="w-5 h-5" /> Connect R2-D2
            </button>
          ) : (
            <button 
              onClick={handleDisconnectBluetooth}
              className="flex items-center justify-center gap-2 bg-red-900/50 border border-red-500 hover:bg-red-800 text-red-100 px-6 py-3 rounded-md font-bold tracking-wider uppercase transition-all shadow-[0_0_15px_rgba(239,68,68,0.3)]"
            >
              <BluetoothOff className="w-5 h-5" /> Disconnect
            </button>
          )}

          {!isVoiceActive ? (
            <button 
              onClick={startVoiceLink}
              className="flex items-center justify-center gap-2 bg-blue-900/50 border border-blue-400 hover:bg-blue-800 text-blue-100 px-6 py-3 rounded-md font-bold tracking-wider uppercase transition-all shadow-[0_0_15px_rgba(59,130,246,0.3)]"
            >
              <Mic className="w-5 h-5" /> Start Voice Link
            </button>
          ) : (
            <button 
              onClick={stopVoiceLink}
              className="flex items-center justify-center gap-2 bg-pink-900/50 border border-pink-500 hover:bg-pink-800 text-pink-100 px-6 py-3 rounded-md font-bold tracking-wider uppercase transition-all shadow-[0_0_15px_rgba(236,72,153,0.3)]"
            >
              <MicOff className="w-5 h-5" /> Stop Voice Link
            </button>
          )}
        </div>
      </header>

      <main className="w-full max-w-3xl grid grid-cols-1 gap-6">
        
        {/* Status Panel */}
        <div className="bg-slate-900/80 border border-cyan-800 rounded-xl p-4 shadow-[inset_0_0_20px_rgba(6,182,212,0.1)]">
          <div className="flex items-center justify-between mb-4 border-b border-cyan-900/50 pb-2">
            <h2 className="text-sm font-bold tracking-widest text-cyan-600 uppercase flex items-center gap-2">
              <Activity className="w-4 h-4" /> System Status
            </h2>
            <div className="flex gap-4 text-xs font-bold uppercase tracking-wider">
              <span className={cn("flex items-center gap-1", isBluetoothConnected ? "text-green-400" : "text-slate-500")}>
                <div className={cn("w-2 h-2 rounded-full", isBluetoothConnected ? "bg-green-400 animate-pulse" : "bg-slate-500")} />
                Hardware
              </span>
              <span className={cn("flex items-center gap-1", isVoiceActive ? "text-blue-400" : "text-slate-500")}>
                <div className={cn("w-2 h-2 rounded-full", isVoiceActive ? "bg-blue-400 animate-pulse" : "bg-slate-500")} />
                AI Link
              </span>
            </div>
          </div>

          {/* Terminal Log */}
          <div className="bg-black/50 rounded border border-cyan-900/30 h-64 overflow-y-auto p-3 font-mono text-xs">
            {logs.length === 0 ? (
              <p className="text-slate-600 italic">Awaiting connection...</p>
            ) : (
              logs.map((log, i) => (
                <div key={i} className="mb-1 flex gap-2">
                  <span className="text-cyan-800 shrink-0">[{log.time}]</span>
                  <span className={cn(
                    log.type === 'info' && "text-cyan-400",
                    log.type === 'action' && "text-yellow-400 font-bold",
                    log.type === 'error' && "text-red-400"
                  )}>
                    {log.type === 'action' ? '> ' : ''}{log.text}
                  </span>
                </div>
              ))
            )}
            <div ref={logsEndRef} />
          </div>
        </div>

        {/* Instructions */}
        <div className="bg-slate-900/80 border border-cyan-800 rounded-xl p-6 text-sm text-cyan-200/70 leading-relaxed">
          <h3 className="text-cyan-500 font-bold uppercase tracking-widest mb-2 flex items-center gap-2">
            <Terminal className="w-4 h-4" /> Operating Instructions
          </h3>
          <ul className="list-disc list-inside space-y-2">
            <li>Ensure your Sphero R2-D2 is powered on and nearby.</li>
            <li>Click <strong>Connect R2-D2</strong> to pair via Web Bluetooth.</li>
            <li>Click <strong>Start Voice Link</strong> to activate the Gemini AI brain.</li>
            <li>Speak naturally to R2-D2. Try commands like:
              <ul className="list-circle list-inside ml-6 mt-1 text-cyan-400/60">
                <li>"R2, hack the security terminal!"</li>
                <li>"We need to repair the hyperdrive, quickly!"</li>
                <li>"Are you ready for the mission?"</li>
                <li>"Secure the perimeter."</li>
              </ul>
            </li>
          </ul>
        </div>

      </main>
    </div>
  );
}
