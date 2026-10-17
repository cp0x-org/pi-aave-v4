import { useEffect } from 'react';
import { Outlet, useLocation, useNavigate, useSearchParams } from 'react-router-dom';

// material-ui
import { styled, useTheme } from '@mui/material/styles';
import AppBar from '@mui/material/AppBar';
import Container from '@mui/material/Container';
import Toolbar from '@mui/material/Toolbar';
import Box from '@mui/material/Box';
import Tabs from '@mui/material/Tabs';
import Tab, { TabProps } from '@mui/material/Tab';

// project imports
import Footer from './Footer';
import Header from './Header';
import MainContentStyled from './MainContentStyled';
import MainCard from 'ui-component/cards/MainCard';
import PageErrorBoundary from 'ui-component/PageErrorBoundary';
import { ThemeMode } from 'config/theme';
import useConfig from 'hooks/useConfig';

// ==============================|| MAIN LAYOUT ||============================== //

const AntTabs = styled(Tabs)(({ theme }) => ({
  background: theme.palette.mode === ThemeMode.DARK ? theme.palette.dark[800] : theme.palette.primary.light,
  width: 'fit-content',
  borderBottom: 'none',
  '& .MuiTabs-flexContainer': {
    border: '1px solid',
    borderRadius: '12px',
    borderColor: '#3F3F3F',
    height: '61px'
  },
  '& .MuiTabs-scroller': {
    borderBottom: 'none'
  },
  borderRadius: '12px',
  boxShadow: 'none',
  '& .MuiTabs-indicator': {
    backgroundColor: theme.palette.secondary.main,
    height: 0
  }
}));

const AntTab = styled((props: TabProps) => <Tab disableRipple {...props} />)(({ theme }) => ({
  textTransform: 'none',
  minWidth: 0,
  fontWeight: theme.typography.fontWeightRegular,
  fontFamily: 'Roboto, -apple-system, BlinkMacSystemFont, "Segoe UI", "Helvetica Neue", Arial, sans-serif',
  fontSize: '16px',
  color: theme.palette.grey[100],
  '&.MuiTab-root': {
    borderRight: '1px solid #3F3F3F',
    borderColor: '#3F3F3F',
    minWidth: '125px'
  },
  '&:hover': {
    color: theme.palette.grey[500],
    opacity: 1
  },
  '&.Mui-selected': {
    color: theme.palette.background.default,
    backgroundColor: theme.palette.secondary.main,
    fontWeight: theme.typography.fontWeightMedium
  },
  '&.Mui-focusVisible': {
    backgroundColor: theme.palette.secondary.main
  }
}));

const TABS = [
  { label: 'Dashboard', path: 'dashboard' },
  { label: 'Deposit', path: 'supply' },
  { label: 'Borrow', path: 'borrow' }
] as const;

export default function MainLayout() {
  const theme = useTheme();
  const { borderRadius, container } = useConfig();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();

  // Market detail pages highlight Supply or Borrow depending on the requested action
  const marketAction = searchParams.get('action');
  const currentTabIndex = location.pathname.startsWith('/market')
    ? marketAction === 'borrow' || marketAction === 'repay'
      ? 2
      : 1
    : TABS.findIndex((tab) => location.pathname.startsWith(`/${tab.path}`));

  useEffect(() => {
    window.history.scrollRestoration = 'manual';
  }, []);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [location.pathname]);

  return (
    <Box sx={{ display: 'flex' }}>
      <AppBar enableColorOnDark position="fixed" color="inherit" elevation={0} sx={{ bgcolor: 'background.default' }}>
        <Toolbar sx={{ p: 1.25 }}>
          <Header />
        </Toolbar>
      </AppBar>

      <MainContentStyled {...{ borderRadius, marginTop: 80 }}>
        <Container
          maxWidth={'lg'}
          sx={{
            ...(!container && { px: { xs: 0 } }),
            minHeight: 'calc(100vh - 228px)',
            display: 'flex',
            flexDirection: 'column'
          }}
        >
          <MainCard>
            <AntTabs value={currentTabIndex === -1 ? false : currentTabIndex} centered>
              {TABS.map((tab, index) => (
                <AntTab
                  wrapped
                  key={tab.path}
                  label={tab.label}
                  sx={{ color: theme.palette.grey[100] }}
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
            </AntTabs>
            <Box sx={{ pt: 3 }}>
              <PageErrorBoundary resetKey={location.pathname}>
                <Outlet />
              </PageErrorBoundary>
            </Box>
          </MainCard>
        </Container>
        <Footer />
      </MainContentStyled>
    </Box>
  );
}
