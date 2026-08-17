import { ReactNode } from 'react';
import { AppShell } from '@components/AppShell';
import { useAuth } from '@contexts/AuthContext';
import { Login } from '@components/Login';
import { Spin } from 'antd';

interface IAuthWrapperProps {
  children: ReactNode;
}

const AuthWrapper = ({ children }: IAuthWrapperProps) => {
  const { user, isLoading } = useAuth();

  if (isLoading) {
    return (
      <div style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        minHeight: '100vh',
        background: '#f0f2f5',
      }}>
        <Spin size="large" tip="Loading session..." />
      </div>
    );
  }

  if (!user) {
    return <Login />;
  }

  return <AppShell>{children}</AppShell>;
};

export default AuthWrapper;
