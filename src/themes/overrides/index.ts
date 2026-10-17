// material-ui
import { Theme } from '@mui/material/styles';

// project imports
import Chip from './Chip';

// ===============================||  OVERRIDES - MAIN  ||=============================== //

export default function ComponentsOverrides(theme: Theme) {
  return { ...Chip(theme) };
}
