import { createBrowserRouter } from 'react-router'
import type { RouteObject } from 'react-router'
import NotFound from '../pages/NotFound.tsx'
import RootLayout from './RootLayout.tsx'
import RouteError from './RouteError.tsx'
import { RequireSession, SessionProvider } from '../features/auth/ui/Session.tsx'
import Login from '../features/auth/ui/Login.tsx'
import Onboarding from '../features/auth/ui/Onboarding.tsx'
import AuthResult from '../features/auth/ui/AuthResult.tsx'
import Account from '../features/auth/ui/Account.tsx'
import AppShell from './AppShell.tsx'
import ProjectHome from '../features/projects/ui/ProjectHome.tsx'
import ProjectPage from '../features/projects/ui/ProjectPage.tsx'
import Invitation from '../features/projects/ui/Invitation.tsx'
import MaterialsRoute from '../features/materials/ui/MaterialsRoute.tsx'

// 개발용 화면은 개발 서버에서만 등록하고 운영 빌드에는 포함하지 않는다
const devRoutes: RouteObject[] = import.meta.env.DEV
  ? [
      {
        path: 'dev/ui',
        lazy: async () => ({
          Component: (await import('../pages/dev/UiCatalog.tsx')).default,
        }),
      },
      {
        path: 'dev/editor',
        lazy: async () => ({
          Component: (await import('../pages/dev/EditorLab.tsx')).default,
        }),
      },
      {
        path: 'dev/reference',
        lazy: async () => ({
          Component: (await import('../pages/dev/RenderReference.tsx')).default,
        }),
      },
    ]
  : []

// 요금 안내와 결제 화면은 운영 빌드에도 열고 예시 상태 화면은 개발 서버에만 둔다
// 결제 설정이 꺼져 있으면 결제 확인, 구독 관리, 플랜 변경은 요금 안내로 돌려보낸다
const subscriptionRoutes: RouteObject[] = [
  { path: 'account/subscription', lazy: async () => ({ Component: (await import('../features/billing/ui/BillingPage.tsx')).SubscriptionPage }) },
  { path: 'account/subscription/manage', lazy: async () => ({ Component: (await import('../features/billing/ui/ManagePage.tsx')).SubscriptionManagePage }) },
  { path: 'account/subscription/change', lazy: async () => ({ Component: (await import('../features/billing/ui/ChangePage.tsx')).PlanChangePage }) },
  { path: 'account/subscription/checkout', lazy: async () => ({ Component: (await import('../features/billing/ui/CheckoutPage.tsx')).CheckoutPage }) },
  { path: 'billing/return', lazy: async () => ({ Component: (await import('../features/billing/ui/BillingReturn.tsx')).BillingReturnPage }) },
]

const billingPreviewRoutes: RouteObject[] = import.meta.env.DEV ? [
  {
    path: 'account/subscription/preview/complete',
    lazy: async () => ({ Component: (await import('../features/billing/ui/BillingPage.tsx')).BillingCompletePreviewPage }),
  },
  {
    path: 'account/subscription/preview/interrupted',
    lazy: async () => ({ Component: (await import('../features/billing/ui/BillingPage.tsx')).BillingInterruptedPreviewPage }),
  },
] : []

export const router = createBrowserRouter([
  {
    path: '/',
    element: <RootLayout />,
    errorElement: <RouteError />,
    children: [
      { element: <SessionProvider />, children: [
        { path: 'login', element: <Login /> },
        { path: 'auth/email', element: <Login /> },
        { path: 'auth/result', element: <AuthResult /> },
        { path: 'auth/error', element: <AuthResult /> },
        { path: 'invite/:token', element: <Invitation /> },
        { element: <RequireSession onboarding />, children: [{ path: 'onboarding', element: <Onboarding /> }] },
        { element: <RequireSession />, children: [{ element: <AppShell />, children: [
          { index: true, element: <ProjectHome /> },
          { path: 'account', element: <Account /> },
          ...subscriptionRoutes,
          ...billingPreviewRoutes,
          { path: 'projects/:projectId', element: <ProjectPage /> },
          { path: 'projects/:projectId/settings', element: <ProjectPage /> },
          { path: 'projects/:projectId/design', lazy: async () => ({
            Component: (await import('../features/design/ui/DesignRoute.tsx')).default,
          }) },
          { path: 'projects/:projectId/materials', element: <MaterialsRoute /> },
          { path: 'projects/:projectId/slides/:slideId?', lazy: async () => ({
            Component: (await import('../features/editor/ui/SlidesRoute.tsx')).default,
          }) },
          { path: 'projects/:projectId/outline', lazy: async () => ({
            Component: (await import('../pages/OutlineRoute.tsx')).default,
          }) },
        ] }] },
      ] },
      ...devRoutes,
      { path: '*', element: <NotFound /> },
    ],
  },
])
