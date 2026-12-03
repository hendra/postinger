import { Route, Switch, Redirect } from 'wouter-preact';
import { ProtectedRoute } from './components/ProtectedRoute';
import { SignIn } from './pages/SignIn';
import { AdminDashboard } from './pages/AdminDashboard';

export function App() {
  return (
    <Switch>
      <Route path="/signin" component={SignIn} />
      <ProtectedRoute path="/" component={AdminDashboard} />
      <Route><Redirect to="/" /></Route>
    </Switch>
  );
}
