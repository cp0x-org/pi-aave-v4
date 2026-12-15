import { styled } from '@mui/material/styles';
import { TextField } from '@mui/material';

export const CustomInput = styled(TextField)({
  '& .MuiInputBase-root': {
    backgroundColor: 'transparent',
    boxShadow: 'none'
  },
  '& .MuiInputBase-input': {
    MozAppearance: 'textfield',
    '&::-webkit-outer-spin-button, &::-webkit-inner-spin-button': {
      WebkitAppearance: 'none',
      margin: 0
    }
  },
  '& .MuiInputBase-input::placeholder': {
    color: 'var(--dim)',
    fontWeight: 400,
    opacity: 1
  }
});
