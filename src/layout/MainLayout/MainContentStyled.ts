// material-ui
import { styled } from '@mui/material/styles';

// project imports
import { ThemeMode } from 'config/theme';

interface MainStyleProps {
  borderRadius: number;
  marginTop?: number;
}

// ==============================|| MAIN LAYOUT - STYLED ||============================== //

const MainContentStyled = styled('main', {
  shouldForwardProp: (prop) => prop !== 'borderRadius' && prop !== 'marginTop'
})<MainStyleProps>(({ theme, borderRadius, marginTop }) => ({
  backgroundColor: theme.palette.mode === ThemeMode.DARK ? theme.palette.dark[800] : theme.palette.grey[100],
  minWidth: '1%',
  width: '100%',
  minHeight: 'calc(100vh - 88px)',
  flexGrow: 1,
  padding: 20,
  marginTop: marginTop ? `${marginTop}px` : 88,
  marginLeft: 20,
  marginRight: 20,
  borderRadius: `${borderRadius}px`,
  borderBottomLeftRadius: 0,
  borderBottomRightRadius: 0,
  [theme.breakpoints.down('md')]: {
    padding: 16
  },
  [theme.breakpoints.down('sm')]: {
    marginLeft: 10,
    marginRight: 10
  }
}));

export default MainContentStyled;
