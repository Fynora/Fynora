import { Text } from 'react-native';
import { Button } from '../../components/Button';
import { typography, useTheme } from '../../theme';
import { FaceBody } from '../../components/sheet/SheetParts';

/** The summary is part of Plus. The original file never is. */
export function PlusFace({ onPlans }: { onPlans: () => void }) {
  const c = useTheme();
  return (
    <FaceBody>
      <Text style={[typography.bodyM, { color: c.ink }]}>A PDF of this statement, made by Fynora from your transactions.</Text>
      <Text style={[typography.bodyM, { color: c.mutedInk }]}>Your original file is always free to save.</Text>
      <Button label="See Plus" onPress={onPlans} />
    </FaceBody>
  );
}
