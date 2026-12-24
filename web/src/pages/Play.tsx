import { hubPages } from '../../../shared/routes';
import { Page } from '../ui/Page';
import { Row, Rows } from '../ui/Row';

export default function Play() {
  return (
    <Page>
      <Rows>
        {hubPages('play').map((r) => <Row key={r.path} to={r.path} name={r.label} note={r.description} />)}
        <Row to="https://www.chess.com/play/online" name="A rated game on chess.com" note="Opens chess.com. The game comes into Games when it is over" external />
      </Rows>
    </Page>
  );
}
