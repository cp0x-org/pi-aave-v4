import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

// material-ui
import { Box, IconButton, Drawer, List, ListItemButton, ListItemText, Typography, useTheme } from '@mui/material';
import { IconMenu2, IconX } from '@tabler/icons-react';

import { HEADER_LINKS } from './MenuItems';

const APP_LINKS = [
  { title: 'Dashboard', to: '/dashboard' },
  { title: 'Deposit', to: '/supply' },
  { title: 'Borrow', to: '/borrow' }
];

const MobileMenu = () => {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const toggle = () => setOpen((v) => !v);

  return (
    <Box sx={{ display: { xs: 'block', md: 'none' } }}>
      <IconButton color="inherit" onClick={toggle} edge="start" size="large" aria-label="open menu">
        <IconMenu2 />
      </IconButton>

      <Drawer
        anchor="right"
        open={open}
        onClose={toggle}
        PaperProps={{ sx: { width: '280px', background: theme.palette.background.default } }}
      >
        <Box sx={{ p: 2, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <Typography variant="h6">Menu</Typography>
          <IconButton color="inherit" onClick={toggle} edge="end" size="small" aria-label="close menu">
            <IconX />
          </IconButton>
        </Box>

        <List component="nav" sx={{ px: 2, pt: 1 }}>
          {APP_LINKS.map((item) => (
            <ListItemButton key={item.to} component={RouterLink} to={item.to} onClick={toggle}>
              <ListItemText primary={item.title} />
            </ListItemButton>
          ))}
          {HEADER_LINKS.map((item) => (
            <ListItemButton
              key={item.href}
              component="a"
              href={item.href}
              target={item.external ? '_blank' : undefined}
              rel="noopener noreferrer"
              onClick={toggle}
            >
              <ListItemText primary={item.title} />
            </ListItemButton>
          ))}
        </List>
      </Drawer>
    </Box>
  );
};

export default MobileMenu;
