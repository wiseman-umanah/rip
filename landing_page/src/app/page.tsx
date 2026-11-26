import { Hero } from "@/components/hero";
import { LaunchProvider } from "@/components/launch";

export default function Home() {
  return (
    <LaunchProvider>
      <main>
        <Hero />
      </main>
    </LaunchProvider>
  );
}
