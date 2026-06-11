import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { MicroserviceOptions, Transport } from '@nestjs/microservices';
import { existsSync } from 'fs';
import { join } from 'path';

// Proto files are committed in-repo at contracts/ (synced from
// maestria-grpc-contracts). PROTO_PATH can override at runtime.
const PROTO_FILENAME = 'sales.proto';

function resolveProtoPath(): string {
  const env = process.env.PROTO_PATH;
  if (env) return env;
  const devPath = join(process.cwd(), 'contracts');
  if (existsSync(join(devPath, PROTO_FILENAME))) return devPath;
  return '/app/protos';
}

async function bootstrap() {
  const protoPath = resolveProtoPath();
  const app = await NestFactory.createMicroservice<MicroserviceOptions>(AppModule, {
    transport: Transport.GRPC,
    options: {
      package: 'sales',
      protoPath: join(protoPath, PROTO_FILENAME),
      url: '0.0.0.0:50055',
    },
  });
  await app.listen();
  console.log(`Sales Microservice is listening on port 50055 (protoPath=${protoPath})`);
}
bootstrap();
