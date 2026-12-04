import { Route, Switch, Redirect } from 'wouter-preact';
import { ProtectedRoute } from './components/ProtectedRoute';
import { SignIn } from './pages/SignIn';
import { SignUp } from './pages/SignUp';
import { ForgotPassword } from './pages/ForgotPassword';
import { AuthCallback } from './pages/AuthCallback';
import { Dashboard } from './pages/Dashboard';
import { Composer } from './pages/Composer';
import { Accounts } from './pages/Accounts';
import { Settings } from './pages/Settings';

export function App() {
  return (
    <Switch>
      <Route path="/signin" component={SignIn} />
      <Route path="/signup" component={SignUp} />
      <Route path="/forgot-password" component={ForgotPassword} />
      <Route path="/auth/callback" component={AuthCallback} />
      <ProtectedRoute path="/" component={Dashboard} />
      <ProtectedRoute path="/composer" component={Composer} />
      <ProtectedRoute path="/accounts" component={Accounts} />
      <ProtectedRoute path="/settings" component={Settings} />
      <Route><Redirect to="/" /></Route>
    </Switch>
  );
}
