import {
  ArrowRight,
  BarChart3,
  Code2,
  Compass,
  FileSpreadsheet,
  House,
  MessageSquareText,
  RefreshCw,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Upload,
  Workflow,
  type LucideIcon,
} from "lucide-react";
import { motion, useInView, useReducedMotion, useScroll, useTransform } from "motion/react";
import { useRef, type ReactNode } from "react";
import { Link } from "react-router-dom";

import { FluidCanvas } from "@/components/landing/FluidCanvas";
import { HeroPreview } from "@/components/landing/HeroPreview";
import { TryQuestion } from "@/components/landing/TryQuestion";
import { Logo } from "@/components/ui/Logo";
import { ScrambleText } from "@/components/ui/ScrambleText";
import { useAuth } from "@/lib/auth";
import { useConfig } from "@/lib/config";

const STEPS: { icon: LucideIcon; title: string; body: string }[] = [
  {
    icon: Upload,
    title: "Add your files",
    body: "Drop in CSV, Excel or Parquet files. Each one is profiled and described so its columns make sense to the AI.",
  },
  {
    icon: MessageSquareText,
    title: "Ask in plain language",
    body: "Type the question the way you would ask a colleague. Follow-up questions keep the context of the chat.",
  },
  {
    icon: BarChart3,
    title: "Get the answer",
    body: "A written answer, a chart that fits the result, the full table, and the SQL that produced it.",
  },
];

const FEATURES: { icon: LucideIcon; title: string; body: string; wide?: boolean }[] = [
  {
    icon: Workflow,
    title: "Questions across files",
    body: "Ask one question that needs several files. The matching columns are found and joined for you, and the answer says which join was used.",
    wide: true,
  },
  {
    icon: Code2,
    title: "SQL you can see and edit",
    body: "Every answer shows its query. Change it and run it again without another AI call.",
  },
  {
    icon: ShieldCheck,
    title: "Read-only by design",
    body: "Each query is parsed and checked before it runs: one SELECT, and only over the tables you added.",
  },
  {
    icon: RefreshCw,
    title: "A folder that keeps itself current",
    body: "Add files in the app or copy them into your data folder. New and changed files load on their own, and each one shows whether it is ready or what went wrong.",
    wide: true,
  },
  {
    icon: Compass,
    title: "Explore before you ask",
    body: "See what every column holds: common values, ranges, empty cells and duplicates. No AI involved.",
  },
  {
    icon: SlidersHorizontal,
    title: "Yours to tune",
    body: "The model, the limits and every prompt live in plain config files you can edit.",
    wide: true,
  },
];

const DATA_FLOW: { icon: LucideIcon; title: string; points: string[] }[] = [
  {
    icon: House,
    title: "Stays on the computer that runs GenQuery",
    points: [
      "Your files, with every row in them",
      "The queries: DuckDB runs them right there",
      "Accounts, chats and pinned answers",
    ],
  },
  {
    icon: Send,
    title: "Goes to the AI model",
    points: [
      "Table and column names, types, value ranges and a few example values per column",
      "Your question, with the last few questions and answers of the same chat",
      "The first rows of each result (30 by default), so it can write the answer",
    ],
  },
];

const STACK = ["DuckDB", "FastAPI", "SQLAlchemy", "sqlglot", "React", "Gemini"];

function Reveal({ children, delay = 0, className }: { children: ReactNode; delay?: number; className?: string }) {
  const reduced = useReducedMotion();
  return (
    <motion.div
      className={className}
      initial={reduced ? false : { opacity: 0, y: 28 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-80px" }}
      transition={{ duration: 0.6, delay, ease: [0.22, 1, 0.36, 1] }}
    >
      {children}
    </motion.div>
  );
}

function SectionHeading({ eyebrow, title, lead }: { eyebrow: string; title: string; lead: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref, { once: true, margin: "-120px" });
  return (
    <div ref={ref} className="mx-auto max-w-2xl text-center">
      <p className="text-xs font-semibold tracking-[0.2em] text-accent uppercase">{eyebrow}</p>
      <h2 className="mt-3 text-3xl font-semibold text-ink sm:text-4xl">
        <ScrambleText text={title} play={inView} duration={800} />
      </h2>
      <p className="mt-4 text-base text-ink-2">{lead}</p>
    </div>
  );
}

function Hero({ tagline }: { tagline: string }) {
  const ref = useRef<HTMLElement>(null);
  const reduced = useReducedMotion();
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start start", "end start"] });
  // The preview card and the copy drift at different speeds as the hero scrolls away.
  const previewY = useTransform(scrollYProgress, [0, 1], [0, reduced ? 0 : -90]);
  const copyY = useTransform(scrollYProgress, [0, 1], [0, reduced ? 0 : 60]);
  const fade = useTransform(scrollYProgress, [0, 0.8], [1, reduced ? 1 : 0.25]);

  return (
    <section ref={ref} className="relative isolate overflow-hidden">
      <div className="app-backdrop absolute inset-0 -z-20" />
      <FluidCanvas className="absolute inset-0 -z-10 h-full w-full [mask-image:linear-gradient(to_bottom,black_72%,transparent)]" />

      <div className="mx-auto grid min-h-dvh max-w-6xl items-center gap-14 px-6 pt-32 pb-20 lg:grid-cols-[1.05fr_0.95fr] lg:gap-10">
        <motion.div style={{ y: copyY, opacity: fade }} className="min-w-0">
          <span className="chip">
            <FileSpreadsheet className="h-3.5 w-3.5 text-accent" />
            Plain language in, answers out
          </span>
          <h1 className="text-gradient mt-6 text-5xl font-semibold sm:text-6xl lg:text-7xl">
            <ScrambleText text={tagline} duration={1300} scrambleClassName="text-[#9fc3ff]" />
          </h1>
          <p className="mt-6 max-w-xl text-lg text-ink-2">
            Add your CSV or Excel files, ask a question the way you would say it, and get the answer, a chart and the
            SQL behind it.
          </p>
          <div className="mt-9 flex flex-wrap items-center gap-3">
            <Link to="/app" className="btn btn-primary h-12 px-6 text-base">
              Open the workspace
              <ArrowRight className="h-4 w-4" />
            </Link>
            <a href="#how" className="btn btn-ghost h-12 px-6 text-base">
              See how it works
            </a>
          </div>
          {reduced ? null : <p className="mt-6 text-sm text-ink-3">Move your pointer across the background.</p>}
        </motion.div>

        <motion.div style={{ y: previewY }} className="flex min-w-0 justify-center lg:justify-end">
          <motion.div
            initial={reduced ? false : { opacity: 0, y: 36, rotate: 1.5 }}
            animate={{ opacity: 1, y: 0, rotate: 0 }}
            transition={{ duration: 0.9, delay: 0.25, ease: [0.22, 1, 0.36, 1] }}
            className="w-full max-w-md min-w-0"
          >
            <HeroPreview />
          </motion.div>
        </motion.div>
      </div>
    </section>
  );
}

export default function Landing() {
  const { config } = useConfig();
  const { session } = useAuth();
  const signedOut = session !== null && session.user === null;

  return (
    <div className="relative bg-bg">
      <header className="fixed inset-x-4 top-4 z-30 mx-auto max-w-6xl">
        <nav className="glass flex items-center justify-between rounded-2xl px-4 py-2.5" aria-label="Main">
          <Link to="/" className="flex" aria-label={`${config.name} home`}>
            <Logo name={config.name} />
          </Link>
          <div className="flex items-center gap-1">
            <a href="#try" className="btn btn-quiet btn-sm hidden md:inline-flex">
              Try a question
            </a>
            <a href="#how" className="btn btn-quiet btn-sm hidden sm:inline-flex">
              How it works
            </a>
            <a href="#features" className="btn btn-quiet btn-sm hidden sm:inline-flex">
              Features
            </a>
            <Link to="/app" className="btn btn-primary btn-sm ml-2">
              {signedOut ? (session.first_run ? "Get started" : "Sign in") : "Open the workspace"}
            </Link>
          </div>
        </nav>
      </header>

      <main>
        <Hero tagline={config.tagline} />

        <section id="try" className="mx-auto max-w-6xl scroll-mt-24 px-6 py-24">
          <SectionHeading
            eyebrow="See it work"
            title="Try a question"
            lead="Pick one to see its answer. The figures come from the sample data that is included."
          />
          <Reveal className="mt-14">
            <TryQuestion />
          </Reveal>
        </section>

        <section id="how" className="mx-auto max-w-6xl scroll-mt-24 px-6 py-24">
          <SectionHeading
            eyebrow="How it works"
            title="From a file to an answer in three steps"
            lead="No dashboards to build and no query language to learn."
          />
          <ol className="mt-14 grid gap-5 md:grid-cols-3">
            {STEPS.map((step, index) => (
              <li key={step.title}>
                <Reveal delay={index * 0.12} className="glass h-full rounded-3xl p-6">
                  <div className="flex items-center justify-between">
                    <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-accent/15 text-accent">
                      <step.icon className="h-5 w-5" />
                    </span>
                    <span className="font-display text-4xl font-semibold text-white/10">0{index + 1}</span>
                  </div>
                  <h3 className="mt-5 text-lg font-semibold text-ink">{step.title}</h3>
                  <p className="mt-2 text-sm text-ink-2">{step.body}</p>
                </Reveal>
              </li>
            ))}
          </ol>
        </section>

        <section id="features" className="mx-auto max-w-6xl scroll-mt-24 px-6 py-24">
          <SectionHeading
            eyebrow="Features"
            title="Built for people who check the numbers"
            lead="Every answer comes with what you need to trust it or correct it."
          />
          <div className="mt-14 grid gap-5 md:grid-cols-3">
            {FEATURES.map((feature, index) => (
              <Reveal
                key={feature.title}
                delay={(index % 3) * 0.08}
                className={`glass rounded-3xl p-6 transition-colors duration-200 hover:border-line-2 ${feature.wide ? "md:col-span-2" : ""}`}
              >
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/[0.06] text-accent">
                  <feature.icon className="h-5 w-5" />
                </span>
                <h3 className="mt-4 text-lg font-semibold text-ink">{feature.title}</h3>
                <p className="mt-2 max-w-prose text-sm text-ink-2">{feature.body}</p>
              </Reveal>
            ))}
          </div>

          <Reveal className="mt-12 flex flex-wrap items-center justify-center gap-2 text-sm text-ink-3">
            <span className="mr-2">Under the hood</span>
            {STACK.map((name) => (
              <span key={name} className="chip text-[0.8rem]">
                {name}
              </span>
            ))}
          </Reveal>
        </section>

        <section id="privacy" className="mx-auto max-w-6xl scroll-mt-24 px-6 py-24">
          <SectionHeading
            eyebrow="Your data"
            title="What stays, and what goes to the AI"
            lead="The AI writes queries and answers. It never gets your files."
          />
          <div className="mt-14 grid gap-5 md:grid-cols-2">
            {DATA_FLOW.map((side, index) => (
              <Reveal key={side.title} delay={index * 0.08} className="glass rounded-3xl p-6">
                <h3 className="flex items-center gap-3 text-lg font-semibold text-ink">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/[0.06] text-accent">
                    <side.icon className="h-5 w-5" />
                  </span>
                  {side.title}
                </h3>
                <ul className="mt-5 flex flex-col divide-y divide-line text-sm text-ink-2">
                  {side.points.map((point) => (
                    <li key={point} className="py-3 first:pt-0 last:pb-0">
                      {point}
                    </li>
                  ))}
                </ul>
              </Reveal>
            ))}
          </div>
          <Reveal className="mx-auto mt-8 max-w-2xl text-center text-sm text-ink-2">
            Exploring a table, refreshing an answer and running your own SQL do not use the AI at all. With a free Gemini
            key, Google may use what is sent to improve its products, so keep sensitive data away from a free key.
          </Reveal>
        </section>

        <section className="px-6 pb-24">
          <Reveal className="glass relative mx-auto max-w-4xl overflow-hidden rounded-[2rem] px-8 py-16 text-center">
            <div className="app-backdrop absolute inset-0 -z-10 opacity-70" />
            <h2 className="text-3xl font-semibold text-ink sm:text-4xl">Bring a file. Ask a question.</h2>
            <p className="mx-auto mt-4 max-w-xl text-ink-2">
              Sample data is included, so you can try it before adding anything of your own.
            </p>
            <Link to="/app" className="btn btn-primary mt-8 h-12 px-7 text-base">
              Open the workspace
              <ArrowRight className="h-4 w-4" />
            </Link>
          </Reveal>
        </section>
      </main>

      <footer className="border-t border-line px-6 py-8">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 text-sm text-ink-3">
          <Logo name={config.name} className="text-ink-2" />
          <span>Runs on your own machine.</span>
        </div>
      </footer>
    </div>
  );
}
