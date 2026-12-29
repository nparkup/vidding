/** 목록 아래 '더 보기' 버튼 (공고 찾기 메뉴 공통): "더 보기 (50 / 1,234건)" 꼴, 한 번에 MORE_STEP 건씩 */
export const MORE_STEP = 50;

export function MoreButton({ shown, total, onMore }: { shown: number; total: number; onMore: () => void }) {
  if (total <= shown) return null;
  return (
    <button type="button" onClick={onMore} className="btn-ghost mt-4 w-full">
      더 보기 ({shown.toLocaleString()} / {total.toLocaleString()}건)
    </button>
  );
}
