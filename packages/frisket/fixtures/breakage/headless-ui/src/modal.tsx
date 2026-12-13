import { Dialog, DialogPanel, Transition, TransitionChild } from "@headlessui/react";

export function Modal({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Transition show={open}>
      <Dialog className="dialog" onClose={onClose}>
        <TransitionChild
          enter="ease-out duration-300"
          enterFrom="opacity-0"
          enterTo="opacity-100"
          leave="ease-in duration-200"
          leaveFrom="opacity-100"
          leaveTo="opacity-0"
        >
          <div className="backdrop" />
        </TransitionChild>
        <TransitionChild
          enter="ease-out duration-300"
          enterFrom="opacity-0 scale-95"
          enterTo="opacity-100 scale-100"
          leave="ease-in duration-200"
          leaveFrom="opacity-100 scale-100"
          leaveTo="opacity-0 scale-95"
        >
          <DialogPanel className="panel">Saved</DialogPanel>
        </TransitionChild>
      </Dialog>
    </Transition>
  );
}
