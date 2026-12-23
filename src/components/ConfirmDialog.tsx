import { useLayoutEffect, useRef } from 'react';

interface ConfirmDialogProps {
  message: string;
  confirmLabel: string;
  cancelLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
}

// 確認の小窓。window.confirm は開いている間ページ全体が止まり、対戦の通信まで切れるので使わない
export function ConfirmDialog({ message, confirmLabel, cancelLabel, onConfirm, onCancel }: ConfirmDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);

  // 閉じるのは、画面から外れる前。後だと、キーボードの位置（フォーカス）が、開く前にいたボタンへ戻らない
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
      aria-label={message}
      className="m-auto max-w-xs rounded-lg bg-gray-800 p-5 text-white shadow-lg backdrop:bg-black/60"
    >
      <p className="mb-4 text-sm leading-relaxed">{message}</p>
      <div className="flex justify-end gap-2">
        <button onClick={onCancel} autoFocus className="px-4 py-2 text-sm bg-gray-700 rounded hover:bg-gray-600">
          {cancelLabel}
        </button>
        <button onClick={onConfirm} className="px-4 py-2 text-sm bg-red-600 font-bold rounded hover:bg-red-500">
          {confirmLabel}
        </button>
      </div>
    </dialog>
  );
}
