import { VoiceChat } from "@/components/VoiceChat";

export default function Home() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-6 p-8 text-center">
      <h1 className="text-4xl font-bold">Tagde Bano</h1>
      <p className="text-lg">Your gym bro who makes sure you show up.</p>
      <VoiceChat />
      <p className="text-sm opacity-70">Development status: Phase 2, memory and check-ins.</p>
    </main>
  );
}
