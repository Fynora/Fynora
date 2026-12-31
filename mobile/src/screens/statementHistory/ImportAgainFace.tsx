import { useState } from 'react';
import { Text, View } from 'react-native';
import { Button } from '../../components/Button';
import { TextField } from '../../components/TextField';
import { typography, useTheme } from '../../theme';
import { FaceBody } from '../../components/sheet/SheetParts';

/** Says what importing a statement again does, and asks for its password once the server wants one. */
export function ImportAgainFace({ needsPassword, wrong, error, busy, onImport }: {
  needsPassword: boolean; wrong: boolean; error: string | null; busy: boolean; onImport: (password?: string) => void;
}) {
  const c = useTheme();
  const [password, setPassword] = useState('');
  const ready = !needsPassword || password !== '';
  /** The keyboard's own key sends what the box holds, which on a slow phone can be ahead of the state. */
  const send = (typed: string) => { if ((!needsPassword || typed !== '') && !busy) onImport(needsPassword ? typed : undefined); };
  return (
    <FaceBody>
      <Text style={[typography.bodyM, { color: c.ink }]}>Fynora reads the stored file again and shows you what it found. Nothing changes until you confirm.</Text>
      <Text style={[typography.bodyM, { color: c.mutedInk }]}>The statement you have stays, and the new one is added beside it.</Text>
      {needsPassword ? (
        <View>
          <TextField
            label="Statement password" secure value={password} onChangeText={setPassword} editable={!busy} autoFocus
            autoCapitalize="none" autoCorrect={false} returnKeyType="go" onSubmitEditing={(e) => send(e.nativeEvent.text)}
            // The bank's password for one document, not a Fynora login: it does not belong in the phone's password manager.
            autoComplete="off" textContentType="none"
            error={wrong ? "That password didn't open this statement. Check it and try again." : null}
          />
          {wrong ? null : <Text style={[typography.bodyS, { color: c.mutedInk }]}>The password your bank uses for this statement.</Text>}
        </View>
      ) : null}
      {error ? <Text accessibilityRole="alert" style={[typography.bodyS, { color: c.dangerInk }]}>{error}</Text> : null}
      <Button label="Read it again" onPress={() => send(password)} loading={busy} disabled={!ready} />
    </FaceBody>
  );
}
