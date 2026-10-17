// material-ui
import { Box, Button, Stack, Theme, useMediaQuery, useTheme } from '@mui/material';

export const HEADER_LINKS = [
  { title: 'Permissionless Interfaces', href: 'https://pi.cp0x.com', external: false },
  { title: 'cp0x', href: 'https://cp0x.com', external: true }
] as const;

const menuButtonStyle = (theme: Theme) => ({
  color: theme.palette.text.primary,
  fontWeight: 500,
  fontSize: '15px',
  textTransform: 'none',
  padding: '6px 16px',
  borderRadius: '8px',
  '&:hover': {
    backgroundColor: theme.palette.primary.light,
    color: theme.palette.primary.main
  }
});

const MenuItems = () => {
  const theme = useTheme();
  const matchDownMd = useMediaQuery(theme.breakpoints.down('md'));

  if (matchDownMd) return null;

  return (
    <Box sx={{ display: 'flex', alignItems: 'center', ml: 2 }}>
      <Stack direction="row" spacing={1}>
        {HEADER_LINKS.map((link) => (
          <Button
            key={link.href}
            href={link.href}
            target={link.external ? '_blank' : undefined}
            rel="noopener noreferrer"
            sx={menuButtonStyle(theme)}
          >
            {link.title}
          </Button>
        ))}
      </Stack>
    </Box>
  );
};

export default MenuItems;
