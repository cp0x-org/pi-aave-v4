import { RouterProvider } from 'react-router-dom';

// routing
import router from 'routes';

// project imports
import NavigationScroll from 'layout/NavigationScroll';
import Notistack from 'ui-component/third-party/Notistack';

import ThemeCustomization from 'themes';

// ==============================|| APP ||============================== //

export default function App() {
  return (
    <ThemeCustomization>
      <NavigationScroll>
        <Notistack>
          <RouterProvider router={router} />
        </Notistack>
      </NavigationScroll>
    </ThemeCustomization>
  );
}
