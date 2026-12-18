import Link from "next/link";

export default function Home() {
  return (
    <main className="grid min-h-dvh place-items-center bg-stone-50 px-6 py-16 text-stone-900">
      <div className="w-full max-w-xl border-s-2 border-emerald-700 ps-6 sm:ps-10">
        <h1 className="text-5xl font-semibold tracking-tight sm:text-7xl">
          FinanPT
        </h1>
        <p className="mt-4 text-lg leading-relaxed text-stone-600">
          개인 자산 관리를 위한 AI 에이전트
        </p>
        <Link href="/login" className="mt-6 inline-block rounded-lg bg-emerald-800 px-5 py-2.5 font-semibold text-white">
          로그인
        </Link>
      </div>
    </main>
  );
}
