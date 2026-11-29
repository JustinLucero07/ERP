'use client';
import { Suspense } from 'react';
import { SalesOrdersPage } from '@/components/sales-orders';

export default function Page() { return <Suspense><SalesOrdersPage kind="quotation" /></Suspense>; }
