'use client';
import { useEffect, useRef, useState } from 'react';

export function useEmailConfirmation() {
  const [accepted, setAccepted] = useState(false);
  const emailInput = useRef<HTMLInputElement>(null);
  const restoringForm = useRef(false);

  useEffect(() => {
    if (!accepted && restoringForm.current) {
      restoringForm.current = false;
      emailInput.current?.focus();
    }
  }, [accepted]);

  function editEmail() {
    restoringForm.current = true;
    setAccepted(false);
  }

  return { accepted, setAccepted, emailInput, editEmail };
}
