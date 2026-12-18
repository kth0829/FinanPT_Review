"use client";

export default function PageError({ retry }: { retry: () => void }) {
  return (
    <main className="mx-auto max-w-md p-8">
      <h1 className="text-xl font-semibold">화면을 불러오지 못했습니다.</h1>
      <p role="alert" className="my-4">잠시 후 다시 시도해 주세요.</p>
      <button className="rounded-lg bg-teal-800 px-4 py-2 text-white" onClick={retry}>
        다시 시도
      </button>
    </main>
  );
}
