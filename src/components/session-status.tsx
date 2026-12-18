export function SessionStatus({ unavailable }: { unavailable: boolean }) {
  return (
    <main className="grid min-h-dvh place-items-center bg-stone-50 px-6 text-center text-stone-700">
      <p role={unavailable ? "alert" : "status"}>
        {unavailable ? "로컬 인증 설정을 확인하고 페이지를 새로고침하세요." : "로그인 상태를 확인하고 있습니다…"}
      </p>
    </main>
  );
}
