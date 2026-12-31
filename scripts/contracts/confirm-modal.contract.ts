import type { ComponentProps } from 'react'
import ConfirmModal from '../../src/components/common/ConfirmModal.jsx'

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
type Assert<T extends true> = T

type Request = import('../../src/pages/ProfilePage.jsx').ConfirmRequest
type Props = ComponentProps<typeof ConfirmModal>
type Confirm = Extract<Props, {hideConfirm?: false}>
type Notice = Extract<Props, {hideConfirm: true}>
export type ConfirmModalChecks = [
  Assert<Equal<Request['onConfirm'], Confirm['onConfirm']>>,
  Assert<Equal<Request['confirmText'], string | undefined>>,
  Assert<Equal<((id: string) => void) extends Confirm['onConfirm'] ? true : false, false>>,
  Assert<Equal<Props['show'], boolean>>,
  Assert<Equal<Props['onHide'], () => void>>,
  Assert<Equal<Confirm['onConfirm'], () => void>>,
  Assert<Equal<Notice['onConfirm'], (() => void) | undefined>>,
  Assert<Equal<Omit<Confirm, 'onConfirm'> extends Props ? true : false, false>>,
  Assert<Equal<ReturnType<typeof ConfirmModal>, React.JSX.Element>>,
]
