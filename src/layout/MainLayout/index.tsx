import { useEffect, useLayoutEffect, useRef, type MouseEvent } from 'react';
import { matchPath, Outlet, useHref, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { AppShell } from '@cp0x/pi-ui';
// The top menu of cp0x.com, the same in every cp0x interface: registers <cp0x-site-menu>.
import '@cp0x/site-menu';
import type {} from '@cp0x/site-menu/react';

import { styled } from '@mui/material/styles';
import Box from '@mui/material/Box';
import Container from '@mui/material/Container';
import Tab from '@mui/material/Tab';
import Tabs from '@mui/material/Tabs';

import { donate, footerLinks, socials } from './Footer';
import ConnectButtonCustom from 'components/ConnectButtonCustom';
import { DASHBOARD_PATH } from 'config/theme';
import RpcSettingsDialog from 'features/settings/RpcSettingsDialog';
import WatchAddress from 'features/settings/WatchAddress';
import PageErrorBoundary from 'ui-component/PageErrorBoundary';
import './MainLayout.css';

const SectionTab = styled(Tab)({
  fontSize: 'var(--t-nav-size)',
  fontWeight: 600,
  whiteSpace: 'nowrap',
  textTransform: 'none',
  minWidth: 0,
  maxWidth: 'none',
  paddingInline: 'clamp(12px, 3vw, 24px)',
  color: 'var(--muted)',
  '@media (max-width: 599.95px)': {
    fontSize: 'var(--t-body-size)',
    paddingInline: 'clamp(8px, 2.5vw, 24px)'
  },
  '&.Mui-selected, &.Mui-selected:hover': {
    color: 'var(--ink)',
    backgroundColor: 'var(--accent-bg)'
  }
});

const TABS = [
  { label: 'Dashboard', path: 'dashboard' },
  { label: 'Deposit', path: 'supply' },
  { label: 'Borrow', path: 'borrow' }
] as const;

export default function MainLayout() {
  const navigate = useNavigate();
  const location = useLocation();
  const homeHref = useHref('/');
  const [searchParams] = useSearchParams();
  const shellRef = useRef<HTMLDivElement>(null);
  const isHome = location.pathname === '/' || matchPath(DASHBOARD_PATH, location.pathname) !== null;

  // Market detail pages highlight Deposit or Borrow depending on the requested action.
  const marketAction = searchParams.get('action');
  const currentTabIndex = location.pathname.startsWith('/market')
    ? marketAction === 'borrow' || marketAction === 'repay'
      ? 2
      : 1
    : TABS.findIndex((tab) => location.pathname.startsWith(`/${tab.path}`));


  const handleShellClick = (event: MouseEvent<HTMLDivElement>) => {
    if (!(event.target instanceof Element)) return;
    const link = event.target.closest<HTMLAnchorElement>('a[href]');
    const header = link?.closest('header');
    if (!link || header?.parentElement?.parentElement !== event.currentTarget) return;

    if (
      link.getAttribute('href') !== homeHref ||
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }

    event.preventDefault();
    navigate('/', { replace: isHome && location.search === '' && location.hash === '' });
  };

  useEffect(() => {
    window.history.scrollRestoration = 'manual';
  }, []);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [location.pathname]);

  useLayoutEffect(() => {
    const header = shellRef.current?.querySelector<HTMLElement>(':scope > div > header');
    if (!header || typeof ResizeObserver === 'undefined') return;

    const rootStyle = document.documentElement.style;
    const updateHeaderHeight = () => rootStyle.setProperty('--app-header-h', `${header.offsetHeight}px`);
    updateHeaderHeight();
    const observer = new ResizeObserver(updateHeaderHeight);
    observer.observe(header, { box: 'border-box' });

    return () => {
      observer.disconnect();
      rootStyle.removeProperty('--app-header-h');
    };
  }, []);

  return (
    <div ref={shellRef} className="aave-shell" onClick={handleShellClick}>
      <AppShell
        product="Aave V4"
        homeHref={homeHref}
        // The short header of the site menu: cp0x, Permissionless Interfaces and More.
        menu={<cp0x-site-menu compact />}
        actions={
          <>
            <RpcSettingsDialog />
            <WatchAddress />
            <ConnectButtonCustom chainStatus="icon" showBalance={false} />
          </>
        }
        labels={{
          menu: 'Open site menu',
          closeMenu: 'Close site menu',
          nav: 'cp0x site links',
          copied: 'Copied',
          copyFailed: 'Failed to copy address',
          copyAddress: (label) => `Copy ${label} address`
        }}
        donate={donate}
        socials={socials}
        footerLinks={footerLinks}
      >
        <Container data-ui="page" maxWidth="lg" sx={{ pt: 2, pb: 2 }}>
          <Box component="nav" aria-label="App sections">
            <Tabs
              value={currentTabIndex === -1 ? false : currentTabIndex}
              centered
              sx={{
                width: 'fit-content',
                maxWidth: '100%',
                mx: 'auto',
                '& .MuiTabs-list': { flexWrap: 'wrap', justifyContent: 'center' }
              }}
            >
              {TABS.map((tab, index) => (
                <SectionTab
                  key={tab.path}
                  label={tab.label}
                  aria-controls="main-content"
                  onClick={() => {
                    const tabPath = `/${tab.path}`;
                    if (currentTabIndex === index && location.pathname === tabPath) {
                      navigate(tabPath, { replace: true, state: { refresh: Date.now() } });
                    } else {
                      navigate(tabPath);
                    }
                  }}
                />
              ))}
            </Tabs>
          </Box>
          <Box id="main-content" sx={{ pt: 3 }}>
            <PageErrorBoundary resetKey={location.pathname}>
              <Outlet />
            </PageErrorBoundary>
          </Box>
        </Container>
      </AppShell>
    </div>
  );
}
