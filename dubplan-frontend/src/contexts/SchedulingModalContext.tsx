import { createContext, useContext, useState } from 'react';

interface SchedulingModalContextType {
  openModal: (castingId?: string) => void;
}

export const SchedulingModalContext = createContext<SchedulingModalContextType>({
  openModal: () => {},
});

export const useSchedulingModal = () => useContext(SchedulingModalContext);
