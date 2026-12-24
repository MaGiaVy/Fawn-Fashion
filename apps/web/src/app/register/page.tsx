import { Suspense } from 'react';
import { DualEraAuthPage } from '@/components/auth/DualEraAuthPage';

export default function RegisterPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-bg" />}>
      <DualEraAuthPage initialTab="register" />
    </Suspense>
  );
}
