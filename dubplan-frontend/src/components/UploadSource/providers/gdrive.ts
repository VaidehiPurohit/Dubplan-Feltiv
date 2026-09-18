import { AssetProvider, AssetProviderMetadata, AssetSource } from '../types';

declare const gapi: any;
declare const google: any;

export class GoogleDriveProvider implements AssetProvider {
  private isConnected: boolean = false;
  private selectedFile: AssetProviderMetadata | null = null;
  private accessToken: string | null = null;
  
  // Credentials should come from environment variables
  private clientId: string = process.env.NEXT_PUBLIC_GDRIVE_CLIENT_ID || '';
  private appId: string = process.env.NEXT_PUBLIC_GDRIVE_APP_ID || '';
  private apiKey: string = process.env.NEXT_PUBLIC_GDRIVE_API_KEY || '';

  async connect(): Promise<boolean> {
    if (!this.clientId || !this.apiKey) {
      console.warn('Google Drive credentials not configured.');
      return false;
    }

    return new Promise((resolve) => {
      // Production OAuth flow implementation using Google Identity Services
      try {
        const client = google.accounts.oauth2.initTokenClient({
          client_id: this.clientId,
          scope: 'https://www.googleapis.com/auth/drive.readonly',
          callback: (response: any) => {
            if (response.error !== undefined) {
              console.error('Google OAuth error', response);
              resolve(false);
              return;
            }
            this.accessToken = response.access_token;
            this.isConnected = true;
            resolve(true);
          },
        });
        client.requestAccessToken();
      } catch (error) {
        console.error('Failed to initialize Google OAuth', error);
        resolve(false);
      }
    });
  }

  async pick(): Promise<AssetProviderMetadata | null> {
    if (!this.isConnected || !this.accessToken) {
      const connected = await this.connect();
      if (!connected) return null;
    }

    return new Promise((resolve) => {
      try {
        // Load the picker API if not already loaded
        gapi.load('picker', () => {
          const view = new gapi.picker.DocsView(gapi.picker.ViewId.DOCS);
          view.setIncludeFolders(true);
          
          const picker = new gapi.picker.PickerBuilder()
            .addView(view)
            .setOAuthToken(this.accessToken)
            .setDeveloperKey(this.apiKey)
            .setAppId(this.appId)
            .setCallback((data: any) => {
              if (data.action === gapi.picker.Action.PICKED) {
                const doc = data.docs[0];
                this.selectedFile = {
                  source: AssetSource.GDRIVE,
                  fileId: doc.id,
                  name: doc.name,
                  mimeType: doc.mimeType,
                  size: doc.sizeBytes,
                  url: doc.url,
                };
                resolve(this.selectedFile);
              } else if (data.action === gapi.picker.Action.CANCEL) {
                resolve(null);
              }
            })
            .build();
            
          picker.setVisible(true);
        });
      } catch (error) {
        console.error('Failed to launch Google Picker', error);
        resolve(null);
      }
    });
  }

  async getMetadata(): Promise<AssetProviderMetadata | null> {
    return this.selectedFile;
  }

  getIsConnected() {
    return this.isConnected;
  }

  setConnected(connected: boolean) {
    this.isConnected = connected;
  }
}

