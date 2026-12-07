import type { ActionState } from './useAction'

export const LOADING_TEXT = '處理中…'

interface Props {
  state: ActionState<unknown>
  /** 成功時顯示的文字；不給就不顯示成功訊息 */
  successMessage?: string
}

/** 顯示 useAction 的狀態：處理中、成功、伺服器錯誤訊息或「連線中斷，結果未確認」 */
export function ActionStatus({ state, successMessage }: Props) {
  switch (state.phase) {
    case 'idle':
      return null
    case 'loading':
      return (
        <p className="status status--loading" role="status">
          {LOADING_TEXT}
        </p>
      )
    case 'success':
      return successMessage ? (
        <p className="status status--success" role="status">
          {successMessage}
        </p>
      ) : null
    case 'error':
      return (
        <p className="status status--error" role="alert">
          {state.message}
        </p>
      )
    case 'network':
      return (
        <p className="status status--network" role="alert">
          {state.message}
        </p>
      )
  }
}
