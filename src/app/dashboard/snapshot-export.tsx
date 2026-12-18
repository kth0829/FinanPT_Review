"use client";

import { useEffect, useRef, useState } from "react";
import { ReviewDialog } from "./review-export";
import { downloadMarkdown } from "@/lib/finance/download-markdown";
import { Download } from "lucide-react";
import { getFirebaseClient } from "@/lib/firebase/client";
import { readFinancialSnapshot } from "@/lib/firebase/snapshot";
import type { FinancialSnapshot } from "@/lib/finance/snapshot";
import { snapshotFilename, snapshotMarkdown } from "@/lib/finance/snapshot-markdown";

export function SnapshotExport({ uid }: { uid: string }) {
  const [open, setOpen] = useState<"snapshot" | "review" | "brief" | null>(null);
  return <>
    <button className="snapshot-open" aria-label="금융 현황 내보내기" title="금융 현황 내보내기" onClick={() => setOpen("snapshot")}>
      <Download aria-hidden="true" /><span>금융 현황 내보내기</span>
    </button>
    {open === "snapshot" && <ExportDialog uid={uid} close={() => setOpen(null)} openReview={setOpen} />}
    {(open === "review" || open === "brief") && <ReviewDialog brief={open === "brief"} uid={uid} close={() => setOpen(null)} />}
  </>;
}

function ExportDialog({ uid, close, openReview }: { uid: string; close: () => void; openReview: (format: "brief" | "review") => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [attempt, setAttempt] = useState(0);
  const [snapshot, setSnapshot] = useState<FinancialSnapshot | null>(null);
  const [readFailed, setReadFailed] = useState(false);
  const [downloadStatus, setDownloadStatus] = useState("");
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      active = false;
      setReadFailed(true);
    }, 30_000);
    readFinancialSnapshot(uid).then(result => {
      if (active) setSnapshot(result);
    }).catch(() => {
      if (active) setReadFailed(true);
    }).finally(() => clearTimeout(timer));
    return () => { active = false; clearTimeout(timer); };
  }, [uid, attempt]);

  function download() {
    if (!snapshot) return;
    try {
      if (getFirebaseClient().auth.currentUser?.uid !== uid) throw new Error();
      downloadMarkdown(snapshotFilename(snapshot), snapshotMarkdown(snapshot));
      setDownloadStatus("브라우저에 다운로드를 요청했습니다.");
    } catch {
      setDownloadStatus("다운로드를 시작하지 못했습니다. 다시 시도해 주세요.");
    }
  }

  return <dialog className="balance-dialog snapshot-dialog" ref={dialog} aria-labelledby="snapshot-heading" onCancel={close}>
    <h2 id="snapshot-heading">금융 현황 내보내기</h2>
    <p>자산·부채 평가액, 월별 현금흐름, 계약연봉 이력과 구성 금액, 급여와 성과급 지급 내역이 포함된 Markdown 파일을 이 기기에 저장합니다. 공유할 때 포함된 금융정보를 확인하세요.</p>
    <p role="status">{readFailed ? "원장 전체를 확인하지 못했습니다. 연결 상태를 확인한 뒤 다시 조회하세요."
      : !snapshot ? "금융 원장을 확인하는 중입니다…"
      : snapshot.empty ? "현재 보고서에 포함할 금융 기록이 없습니다. 빈 상태 보고서를 받을 수 있습니다."
      : `계산 기준일 ${snapshot.asOf} · ${snapshot.warnings.length ? "미확인 항목과 주의사항을 보고서에 표시합니다." : "조회가 완료되었습니다."}`}</p>
    <p>AI 분석용 요약에는 모든 저장 시나리오의 연말 결과를, 종합 보고서에는 선택한 시나리오의 월별 계산과 검증용 JSON을 담습니다.</p>
    <div className="snapshot-actions">
      {readFailed ? <button onClick={() => { setReadFailed(false); setAttempt(n => n + 1); }}>다시 조회</button>
        : <button onClick={download} disabled={!snapshot}>Markdown 다운로드</button>}
      <button onClick={() => openReview("brief")}>AI 분석용 요약 보고서</button>
      <button onClick={() => openReview("review")}>종합 분석 보고서</button>
      <button onClick={close}>닫기</button>
    </div>
    {downloadStatus && <p role="status">{downloadStatus}</p>}
  </dialog>;
}
