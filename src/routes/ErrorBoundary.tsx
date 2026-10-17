import { isRouteErrorResponse, useRouteError } from 'react-router-dom';

// material-ui
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';

// ==============================|| ROUTE ERROR BOUNDARY ||============================== //

export default function ErrorBoundary() {
  const error = useRouteError();

  let message = 'Something went wrong. Reload the page or check your RPC settings.';
  if (isRouteErrorResponse(error)) {
    message = error.status === 404 ? 'Error 404 - This page does not exist.' : `Error ${error.status} - ${error.statusText}`;
  } else if (error instanceof Error) {
    message = error.message;
  }

  return (
    <Box sx={{ p: 3 }}>
      <Alert severity="error">{message}</Alert>
    </Box>
  );
}
