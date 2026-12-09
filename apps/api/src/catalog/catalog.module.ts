import { Module } from '@nestjs/common';
import { CatalogController } from './catalog.controller';
import { CustomerInteractionController } from './customer-interaction.controller';
import { OffersController } from './offers.controller';
import { PrismaModule } from '../prisma/prisma.module';
import { ReviewRequestService } from './review-request.service';
import { ReviewLinkTokenService } from './review-link-token.service';
import { ReviewsService } from './reviews.service';
import { ReviewLinkController } from './review-link.controller';

@Module({
  imports: [PrismaModule],
  controllers: [CatalogController, CustomerInteractionController, ReviewLinkController, OffersController],
  providers: [ReviewRequestService, ReviewLinkTokenService, ReviewsService],
})
export class CatalogModule {}
